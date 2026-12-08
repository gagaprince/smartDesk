/**
 * LoRA 批量训练: IPC 入口与双段位调度
 * 预处理段(download/crop)与训练段(caption 起)拆成两条独立队列:
 *   - 预处理内部串行(smartcut 单任务锁 + 下载窗口单例), 但可与训练段并行,
 *     训练进行时新建任务仍能立刻下载裁切, 到人工卡口停下而不打扰训练
 *   - 训练段全局单飞(单 GPU + 同一个 AcademiaSD 训练器), 其余训练任务排队
 */
import { registHandle, getMainWindow } from '../ipc';
import { HandleEvents, RenderReceiveEvents } from '@/common/eventConst';
import {
    initStore,
    getConfig,
    updateConfig,
    listJobs,
    getJob,
    upsertJob,
    removeJob,
    createJobRecord,
    appendLog,
    projectNameExists,
    sanitizeProjectName,
    suggestProjectName,
    uniqueProjectName,
    newBatchId,
    listJobsByBatch,
    batchHasAwaiting,
    extractProfileUrl,
    detectPlatform,
    updateJobModelName,
    STAGE_KEYS,
} from './jobStore';
import { runJobPipeline } from './pipeline';

const fs = require('fs');
const path = require('path');
const { app, shell } = require('electron');

const DATASET_IMAGE_SUFFIXES = new Set(['.jpg', '.jpeg', '.png', '.webp', '.bmp']);

const countDatasetImages = (dir) => {
    if (!dir || !fs.existsSync(dir)) return 0;
    let count = 0;
    const walk = (current) => {
        fs.readdirSync(current).forEach((name) => {
            const full = path.join(current, name);
            if (fs.statSync(full).isDirectory()) {
                walk(full);
            } else if (DATASET_IMAGE_SUFFIXES.has(path.extname(full).toLowerCase())) {
                count += 1;
            }
        });
    };
    walk(dir);
    return count;
};

let preprocessQueue = [];
let trainQueue = [];
let preprocessPumping = false;
let trainBusy = false;

const emit = (payload) => {
    const win = getMainWindow();
    if (win && !win.isDestroyed()) {
        win.webContents.send(RenderReceiveEvents.LORA_BATCH_PROGRESS, payload);
    }
};

const makeHooks = (job) => {
    const save = () => upsertJob(job);
    const setStage = (stage, status, percent, message) => {
        const stageState = job.stageStatus[stage];
        if (!stageState) return;
        stageState.status = status;
        if (typeof percent === 'number') stageState.percent = percent;
        if (message) stageState.message = message;
        stageState.updatedAt = Date.now();
        if (status === 'running') {
            stageState.startedAt = stageState.startedAt || Date.now();
            job.stage = stage;
        }
        if (status === 'done') {
            stageState.percent = 100;
            stageState.finishedAt = Date.now();
        }
        if (message) appendLog(job, stage, message);
        upsertJob(job);
        emit({ type: 'update', jobId: job.id, job: getJob(job.id) });
    };
    return { save, setStage };
};

// 批次屏障: 已通过裁切卡口的任务, 必须等同批次所有任务都完成人工确认才放行训练阶段,
// 让下载/裁切先行、人工审核集中、训练在确认后串行执行
const isBatchReady = (job) => {
    const cropState = job.stageStatus && job.stageStatus.crop;
    if (cropState && cropState.status === 'done' && job.status === 'queued') {
        return !batchHasAwaiting(job.batchId);
    }
    return true;
};

// 排队中的任务被停止(含一键暂停)时, 同步落盘为已停止, 避免界面一直显示排队中
const settleStoppedQueued = (job) => {
    if (job && job.stopRequested && job.status === 'queued') {
        job.status = 'stopped';
        appendLog(job, job.stage || 'pipeline', '任务已停止，可点击重试或一键恢复继续');
        upsertJob(job);
        emit({ type: 'update', jobId: job.id, job: getJob(job.id) });
    }
};

// crop 已完成的 queued 任务走训练段, 其余(新建/重裁/下载裁切失败重试)走预处理段
const belongsToTrainSegment = (job) => {
    const cropState = job.stageStatus && job.stageStatus.crop;
    return !!cropState && cropState.status === 'done';
};

// 预处理泵: 串行消费下载/裁切任务, 与训练泵互不阻塞
async function pumpPreprocess() {
    if (preprocessPumping) return;
    preprocessPumping = true;
    try {
        while (preprocessQueue.length) {
            const jobId = preprocessQueue[0];
            const job = getJob(jobId);
            if (!job || job.stopRequested || job.status === 'stopped') {
                preprocessQueue.shift();
                settleStoppedQueued(job);
            } else {
                preprocessQueue.shift();
                emit({ type: 'update', jobId: job.id, job: getJob(job.id) });
                await runJobPipeline(job, makeHooks(job), 'preprocess');
                emit({ type: 'update', jobId: job.id, job: getJob(job.id) });
            }
        }
    } finally {
        preprocessPumping = false;
    }
}

// 训练泵: 全局单飞, 队头撞批次屏障时让出, 等批量确认后再次触发
async function pumpTrain() {
    if (trainBusy) return;
    const jobId = trainQueue[0];
    if (!jobId) return;
    const job = getJob(jobId);
    if (!job || job.stopRequested || job.status === 'stopped') {
        trainQueue.shift();
        settleStoppedQueued(job);
        pumpTrain();
        return;
    }
    if (!isBatchReady(job)) {
        // 队头在等同批次人工确认, 让出泵; 批量确认后 enqueue 会再次触发
        return;
    }
    trainQueue.shift();
    trainBusy = true;
    try {
        emit({ type: 'update', jobId: job.id, job: getJob(job.id) });
        await runJobPipeline(job, makeHooks(job), 'train');
        emit({ type: 'update', jobId: job.id, job: getJob(job.id) });
    } finally {
        trainBusy = false;
    }
    if (trainQueue.length) pumpTrain();
}

// 按任务当前段位自动分流到对应队列并触发对应泵
const enqueue = (jobId) => {
    const job = getJob(jobId);
    if (!job) return;
    if (belongsToTrainSegment(job)) {
        if (!trainQueue.includes(jobId)) trainQueue.push(jobId);
        pumpTrain();
    } else {
        if (!preprocessQueue.includes(jobId)) preprocessQueue.push(jobId);
        pumpPreprocess();
    }
};

const dropFromQueues = (jobId) => {
    preprocessQueue = preprocessQueue.filter((id) => id !== jobId);
    trainQueue = trainQueue.filter((id) => id !== jobId);
};

// 应用重启后从持久化的 jobs.json 重建内存队列:
// queued 任务还没真正开跑, 按创建顺序恢复排队, app ready 后由泵自动继续
const restoreQueue = () => {
    preprocessQueue = [];
    trainQueue = [];
    listJobs()
        .filter((job) => job.status === 'queued')
        .sort((a, b) => a.createdAt - b.createdAt)
        .forEach((job) => {
            if (belongsToTrainSegment(job)) {
                trainQueue.push(job.id);
            } else {
                preprocessQueue.push(job.id);
            }
        });
};

// ---------------- IPC handlers ----------------

const handleGetConfig = () => getConfig();

const handleSetConfig = (patch) => updateConfig(patch || {});

const handleListJobs = () => listJobs();

const handleCreateJob = (payload = {}) => {
    const profileUrl = extractProfileUrl(payload.profileUrlText || payload.profileUrl || '');
    const platform = detectPlatform(profileUrl);
    if (!profileUrl || !platform) {
        throw new Error('无法从输入中识别小红书或抖音主页链接');
    }
    const projectName = sanitizeProjectName(payload.projectName || suggestProjectName());
    if (!projectName) {
        throw new Error('项目名不合法，仅支持英文、数字、下划线与短横线');
    }
    if (projectNameExists(projectName)) {
        throw new Error(`项目名 ${projectName} 已存在，请换一个`);
    }
    const job = createJobRecord({
        profileUrl,
        projectName,
        platform,
        totalSteps: payload.totalSteps,
    });
    // 同名任务记录已删除但磁盘残留仍可能存在(raw/dataset), 新任务开始前整体清空, 避免旧素材混入
    if (fs.existsSync(job.paths.jobDir)) {
        fs.rmSync(job.paths.jobDir, { recursive: true, force: true });
        appendLog(job, 'download', '检测到同名项目的历史素材目录，已清空后重新下载');
    }
    upsertJob(job);
    appendLog(job, 'download', `任务已创建：${profileUrl}`);
    upsertJob(job);
    enqueue(job.id);
    return job;
};

// 批量创建: 每行一个主页链接, 同属一个批次, 项目名自动加序号去重
const handleCreateBatchJobs = (payload = {}) => {
    const sourceMode = payload.taskMode === 'single' ? 'noteLinks' : 'profile';
    const lines = String(payload.profileUrlText || '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
    if (sourceMode === 'noteLinks') {
        const projectName = sanitizeProjectName(payload.projectName || suggestProjectName());
        if (!projectName) {
            throw new Error('项目名不合法，仅支持英文、数字、下划线与短横线');
        }
        if (projectNameExists(projectName)) {
            throw new Error(`项目名 ${projectName} 已存在，请换一个`);
        }
        const noteLinks = [];
        const errors = [];
        lines.forEach((line, idx) => {
            const noteUrl = extractProfileUrl(line);
            const platform = detectPlatform(noteUrl);
            if (!noteUrl || !platform) {
                errors.push(`第 ${idx + 1} 行无法识别小红书或抖音作品链接`);
                return;
            }
            if (noteLinks.includes(noteUrl)) {
                errors.push(`第 ${idx + 1} 行链接重复，已跳过`);
                return;
            }
            noteLinks.push(noteUrl);
        });
        if (!noteLinks.length) {
            throw new Error(errors[0] || '没有可创建的有效作品链接');
        }
        const platforms = new Set(noteLinks.map((link) => detectPlatform(link)));
        const platform = platforms.size > 1 ? 'mixed' : [...platforms][0];
        const job = createJobRecord({
            profileUrl: noteLinks[0],
            projectName,
            platform,
            totalSteps: payload.totalSteps,
            sourceMode: 'noteLinks',
            noteLinks,
        });
        if (fs.existsSync(job.paths.jobDir)) {
            fs.rmSync(job.paths.jobDir, { recursive: true, force: true });
            appendLog(job, 'download', '检测到同名项目的历史素材目录，已清空后重新下载');
        }
        upsertJob(job);
        appendLog(job, 'download', `单任务模式已创建：合并 ${noteLinks.length} 个作品链接`);
        upsertJob(job);
        enqueue(job.id);
        return { batchId: job.batchId, jobs: [job], errors };
    }
    const entries = [];
    const errors = [];
    lines.forEach((line, idx) => {
        const profileUrl = extractProfileUrl(line);
        const platform = detectPlatform(profileUrl);
        if (!profileUrl || !platform) {
            errors.push(`第 ${idx + 1} 行无法识别小红书或抖音链接`);
            return;
        }
        if (entries.some((entry) => entry.profileUrl === profileUrl)) {
            errors.push(`第 ${idx + 1} 行链接重复，已跳过`);
            return;
        }
        entries.push({ profileUrl, platform });
    });
    if (!entries.length) {
        throw new Error(errors[0] || '没有可创建的有效链接');
    }

    const batchId = newBatchId();
    const baseName = sanitizeProjectName(payload.projectName || suggestProjectName());
    const jobs = [];
    entries.forEach((entry, i) => {
        const projectName = entries.length === 1
            ? sanitizeProjectName(payload.projectName || suggestProjectName())
            : uniqueProjectName(`${baseName}-${String(i + 1).padStart(2, '0')}`);
        if (entries.length === 1 && projectNameExists(projectName)) {
            throw new Error(`项目名 ${projectName} 已存在，请换一个`);
        }
        const job = createJobRecord({
            profileUrl: entry.profileUrl,
            projectName,
            batchId,
            platform: entry.platform,
            totalSteps: payload.totalSteps,
        });
        // 同名任务记录已删除但磁盘残留仍可能存在(raw/dataset), 新任务开始前整体清空
        if (fs.existsSync(job.paths.jobDir)) {
            fs.rmSync(job.paths.jobDir, { recursive: true, force: true });
            appendLog(job, 'download', '检测到同名项目的历史素材目录，已清空后重新下载');
        }
        upsertJob(job);
        appendLog(
            job,
            'download',
            `批次任务已创建（${i + 1}/${entries.length}）：${entry.profileUrl}`,
        );
        upsertJob(job);
        jobs.push(job);
        enqueue(job.id);
    });
    return { batchId, jobs, errors };
};

const handleStopJob = (jobId) => {
    const job = getJob(jobId);
    if (!job) throw new Error('任务不存在');
    if (job.status !== 'running' && job.status !== 'queued') {
        throw new Error('当前任务状态不支持停止');
    }
    job.stopRequested = true;
    if (job.status === 'queued') {
        // 排队任务(含预处理/训练两条队列)立即挂起, 不必等泵消费到它
        dropFromQueues(job.id);
        settleStoppedQueued(job);
    } else {
        appendLog(job, job.stage || 'pipeline', '已请求停止，将在当前步骤安全退出');
        upsertJob(job);
        emit({ type: 'update', jobId: job.id, job: getJob(job.id) });
    }
    return { success: true };
};

// 失败/停止任务重新排队: 已完成阶段保留, 其余阶段回到待执行, 从断点继续
const resetJobForRetry = (job) => {
    job.stopRequested = false;
    job.error = '';
    job.status = 'queued';
    Object.keys(job.stageStatus).forEach((stage) => {
        const stageState = job.stageStatus[stage];
        if (stageState.status !== 'done') {
            stageState.status = 'pending';
            stageState.percent = 0;
            stageState.message = '';
        }
    });
};

const handleRetryJob = (jobId) => {
    const job = getJob(jobId);
    if (!job) throw new Error('任务不存在');
    if (job.status !== 'failed' && job.status !== 'stopped') {
        throw new Error('仅失败或已停止的任务可以重试');
    }
    resetJobForRetry(job);
    upsertJob(job);
    enqueue(job.id);
    return job;
};

// 一键暂停: 运行中的任务请求安全退出, 排队中的任务直接挂起
const handlePauseAll = () => {
    const targets = listJobs()
        .filter((job) => job.status === 'running' || job.status === 'queued');
    targets.forEach((job) => {
        job.stopRequested = true;
        if (job.status === 'queued') {
            job.status = 'stopped';
            appendLog(job, job.stage || 'pipeline', '一键暂停：排队任务已挂起，可一键恢复');
        } else {
            appendLog(job, job.stage || 'pipeline', '一键暂停：请求停止当前任务，将在当前步骤安全退出');
        }
        upsertJob(job);
        emit({ type: 'update', jobId: job.id, job: getJob(job.id) });
    });
    const pauseIds = new Set(targets.map((job) => job.id));
    preprocessQueue = preprocessQueue.filter((id) => !pauseIds.has(id));
    trainQueue = trainQueue.filter((id) => !pauseIds.has(id));
    return { count: targets.length };
};

// 一键恢复: 全部已停止任务重新排队, 已完成的阶段不会重跑
const handleResumeAll = () => {
    const targets = listJobs().filter((job) => job.status === 'stopped');
    if (!targets.length) throw new Error('没有已暂停的任务可以恢复');
    targets.forEach((job) => {
        resetJobForRetry(job);
        appendLog(job, job.stage || 'pipeline', '一键恢复：任务重新排队，从断点阶段继续');
        upsertJob(job);
    });
    targets.forEach((job) => enqueue(job.id));
    return { count: targets.length };
};

const handleRemoveJob = (jobId) => {
    removeJob(jobId);
    dropFromQueues(jobId);
    emit({ type: 'remove', jobId });
    return { success: true };
};

const handleConfirmJob = (jobId) => {
    const job = getJob(jobId);
    if (!job) throw new Error('任务不存在');
    if (job.status !== 'awaiting_confirm') {
        throw new Error('仅等待素材确认的任务可以继续');
    }
    const imageCount = countDatasetImages(job.paths.datasetDir);
    if (imageCount < job.params.minImages) {
        throw new Error(`当前素材仅 ${imageCount} 张，低于下限 ${job.params.minImages} 张，请重新裁切或补回删除的素材`);
    }
    job.stats.datasetCount = imageCount;
    job.status = 'queued';
    job.error = '';
    appendLog(job, 'crop', `人工确认素材 ${imageCount} 张，继续后续训练流程`);
    upsertJob(job);
    enqueue(job.id);
    return job;
};

const handleRecropJob = (jobId) => {
    const job = getJob(jobId);
    if (!job) throw new Error('任务不存在');
    if (job.status !== 'awaiting_confirm') {
        throw new Error('仅等待素材确认的任务可以重新裁切');
    }
    // 保留下载产物, 清空旧裁切结果并从 crop 阶段重来
    fs.rmSync(job.paths.datasetDir, { recursive: true, force: true });
    const cropIndex = STAGE_KEYS.indexOf('crop');
    STAGE_KEYS.forEach((stage, index) => {
        if (index >= cropIndex) {
            const stageState = job.stageStatus[stage];
            stageState.status = 'pending';
            stageState.percent = 0;
            stageState.message = '';
            stageState.startedAt = 0;
            stageState.finishedAt = 0;
        }
    });
    job.status = 'queued';
    job.error = '';
    job.stage = '';
    appendLog(job, 'crop', '用户要求重新裁切，任务从智能裁切阶段重来');
    upsertJob(job);
    enqueue(job.id);
    return job;
};

// 批量确认: 同批次所有 awaiting_confirm 任务统一校验素材下限后一次性放行
const handleConfirmBatch = (batchId) => {
    const jobs = listJobsByBatch(batchId).filter((job) => job.status === 'awaiting_confirm');
    if (!jobs.length) {
        throw new Error('该批次没有等待素材确认的任务');
    }
    const problems = [];
    jobs.forEach((job) => {
        const imageCount = countDatasetImages(job.paths.datasetDir);
        if (imageCount < job.params.minImages) {
            problems.push(`${job.projectName} 仅 ${imageCount} 张，低于下限 ${job.params.minImages} 张`);
        }
    });
    if (problems.length) {
        throw new Error(`批量确认被拦截：${problems.join('；')}`);
    }
    jobs.forEach((job) => {
        const imageCount = countDatasetImages(job.paths.datasetDir);
        job.stats.datasetCount = imageCount;
        job.status = 'queued';
        job.error = '';
        appendLog(job, 'crop', `批次统一确认素材 ${imageCount} 张，继续后续训练流程`);
        upsertJob(job);
    });
    jobs.forEach((job) => enqueue(job.id));
    return { batchId, count: jobs.length };
};

const handleRenameJob = (payload = {}) => {
    const job = updateJobModelName(payload.jobId, payload.modelName || '');
    emit({ type: 'update', jobId: job.id, job: getJob(job.id) });
    return job;
};

const handleOpenDir = (dir) => {
    if (!dir) return { success: false, error: '目录为空' };
    try {
        fs.mkdirSync(dir, { recursive: true });
    } catch (err) {
        return { success: false, error: `目录创建失败: ${err.message}` };
    }
    return shell.openPath(dir).then((err) => ({ success: !err, error: err || '' }));
};

initStore();
restoreQueue();
app.whenReady().then(() => {
    if (preprocessQueue.length) pumpPreprocess();
    if (trainQueue.length) pumpTrain();
});

registHandle(HandleEvents.LORA_BATCH_GET_CONFIG, handleGetConfig);
registHandle(HandleEvents.LORA_BATCH_SET_CONFIG, handleSetConfig);
registHandle(HandleEvents.LORA_BATCH_LIST_JOBS, handleListJobs);
registHandle(HandleEvents.LORA_BATCH_CREATE_JOB, handleCreateJob);
registHandle(HandleEvents.LORA_BATCH_CREATE_BATCH, handleCreateBatchJobs);
registHandle(HandleEvents.LORA_BATCH_STOP_JOB, handleStopJob);
registHandle(HandleEvents.LORA_BATCH_RETRY_JOB, handleRetryJob);
registHandle(HandleEvents.LORA_BATCH_REMOVE_JOB, handleRemoveJob);
registHandle(HandleEvents.LORA_BATCH_CONFIRM_JOB, handleConfirmJob);
registHandle(HandleEvents.LORA_BATCH_CONFIRM_BATCH, handleConfirmBatch);
registHandle(HandleEvents.LORA_BATCH_RECROP_JOB, handleRecropJob);
registHandle(HandleEvents.LORA_BATCH_RENAME_JOB, handleRenameJob);
registHandle(HandleEvents.LORA_BATCH_OPEN_DIR, handleOpenDir);
registHandle(HandleEvents.LORA_BATCH_PAUSE_ALL, handlePauseAll);
registHandle(HandleEvents.LORA_BATCH_RESUME_ALL, handleResumeAll);
