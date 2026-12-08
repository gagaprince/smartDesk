<template>
  <div class="lora-batch-page">
    <el-card class="section-card">
      <template #header>
        <div class="card-header">
          <el-icon><FolderOpened /></el-icon>
          <span>目录配置</span>
        </div>
      </template>
      <el-form label-width="150px">
        <el-form-item label="批量训练工作区">
          <div class="dir-row">
            <el-input
              v-model="config.workspaceDir"
              class="dir-input"
              placeholder="任务素材与数据集的根目录"
            >
              <template #append>
                <el-icon
                  class="select-folder"
                  color="#fece65"
                  size="20"
                  @click="selectWorkspace"
                >
                  <Folder />
                </el-icon>
              </template>
            </el-input>
            <el-button
              :disabled="!config.workspaceDir"
              @click="openDir(config.workspaceDir)"
            >
              打开目录
            </el-button>
          </div>
        </el-form-item>
        <el-form-item label="LoRA 导出目录">
          <div class="dir-row">
            <el-input
              v-model="config.loraExportDir"
              class="dir-input"
              placeholder="训练完成后模型复制到的 ComfyUI loras 目录"
            >
              <template #append>
                <el-icon
                  class="select-folder"
                  color="#fece65"
                  size="20"
                  @click="selectExportDir"
                >
                  <Folder />
                </el-icon>
              </template>
            </el-input>
          </div>
        </el-form-item>
      </el-form>
    </el-card>

    <el-card class="section-card">
      <template #header>
        <div class="card-header">
          <el-icon><Histogram /></el-icon>
          <span>新建训练任务（小红书 / 抖音主页 → 无人值守全流程）</span>
        </div>
      </template>
      <div class="xhs-login-row">
        <span class="login-label">小红书登录：</span>
        <template v-if="xhsStatus.loggedIn">
          <el-tag type="success">
            已登录<template v-if="xhsStatus.nickname">
              ：{{ xhsStatus.nickname }}
            </template>
          </el-tag>
          <el-button
            link
            type="primary"
            size="small"
            @click="handleXhsLogout"
          >
            退出登录
          </el-button>
        </template>
        <el-button
          v-else
          type="primary"
          plain
          size="small"
          :loading="xhsLogging"
          @click="handleXhsLogin"
        >
          小红书扫码登录
        </el-button>
        <el-text
          type="info"
          size="small"
        >
          小红书主页解析需要登录态，与短视频下载页共用；抖音主页匿名访问，无需登录
        </el-text>
      </div>
      <el-input
        v-model="form.profileUrlText"
        type="textarea"
        :rows="5"
        :placeholder="linkInputPlaceholder"
      />
      <el-radio-group
        v-model="form.taskMode"
        class="mode-switch"
        size="small"
      >
        <el-radio-button label="multi">
          多任务模式（多个主页 → 多条任务）
        </el-radio-button>
        <el-radio-button label="single">
          单任务模式（多个作品 → 一条任务）
        </el-radio-button>
      </el-radio-group>
      <div class="project-row">
        <span class="login-label">项目名：</span>
        <el-input
          v-model="form.projectName"
          class="project-input"
          :placeholder="form.taskMode === 'single' ? '单任务模式必填，由你自定义命名' : '单任务可指定；批量留空，自动加序号命名'"
        />
        <el-button
          size="small"
          @click="fillSuggestName"
        >
          自动命名
        </el-button>
        <span class="login-label">训练步数：</span>
        <el-input-number
          v-model="form.totalSteps"
          class="steps-input"
          :min="MIN_TOTAL_STEPS"
          :max="MAX_TOTAL_STEPS"
          :step="100"
          :step-strictly="true"
          controls-position="right"
        />
        <span class="login-label">触发词固定：</span>
        <el-tag>gaga</el-tag>
      </div>
      <div class="params-row">
        <el-tag
          v-for="item in paramTags"
          :key="item"
          size="small"
          type="info"
        >
          {{ item }}
        </el-tag>
      </div>
      <div class="action-row">
        <el-button
          type="primary"
          :loading="creating"
          @click="createJob"
        >
          创建并开始
        </el-button>
        <el-text
          type="info"
          size="small"
        >
          {{ flowTip }}
        </el-text>
      </div>
    </el-card>

    <el-card
      v-if="awaitingJobs.length"
      class="section-card review-entry-card"
    >
      <el-alert
        type="warning"
        :closable="false"
        show-icon
      >
        <div class="review-entry">
          <div>
            <div class="review-entry-title">
              {{ awaitingJobs.length }} 个任务素材待人工确认（共 {{ totalReviewImages }} 张）
            </div>
            <div class="review-entry-desc">
              同批任务已全部裁切完，集中审核删图后一键确认，训练阶段将串行自动执行
            </div>
          </div>
          <el-button
            type="primary"
            @click="openReview"
          >
            打开批量审核
          </el-button>
        </div>
      </el-alert>
    </el-card>

    <el-card class="section-card">
      <template #header>
        <div class="card-header">
          <span>任务队列（{{ jobs.length }}）</span>
          <el-button
            size="small"
            type="warning"
            plain
            :disabled="!activeJobs.length"
            @click="pauseAllJobs"
          >
            一键暂停（{{ activeJobs.length }}）
          </el-button>
          <el-button
            size="small"
            type="success"
            plain
            :disabled="!stoppedJobs.length"
            @click="resumeAllJobs"
          >
            一键恢复（{{ stoppedJobs.length }}）
          </el-button>
          <el-button
            size="small"
            @click="loadJobs"
          >
            刷新
          </el-button>
        </div>
      </template>
      <el-empty
        v-if="!jobs.length"
        description="暂无训练任务"
      />
      <el-table
        v-else
        :data="pagedJobs"
        style="width: 100%"
      >
        <el-table-column
          prop="projectName"
          label="项目 / 人物"
          min-width="160"
        >
          <template #default="scope">
            <div class="job-name">
              <el-tag
                size="small"
                :type="scope.row.platform === 'dy' ? 'danger' : 'success'"
                class="platform-tag"
              >
                {{ platformLabel(scope.row) }}
              </el-tag>
              <span>{{ scope.row.projectName }}</span>
            </div>
            <div class="job-nickname">
              {{ scope.row.nickname || '未解析' }}
              <el-tag
                v-if="scope.row.modelName"
                size="small"
                type="warning"
                class="model-name-tag"
              >
                模型：{{ scope.row.modelName }}
              </el-tag>
            </div>
          </template>
        </el-table-column>
        <el-table-column
          label="阶段"
          width="110"
        >
          <template #default="scope">
            {{ scope.row.status === 'awaiting_confirm' ? '待确认' : (stageLabel(scope.row.stage) || '排队中') }}
          </template>
        </el-table-column>
        <el-table-column
          label="进度"
          min-width="170"
        >
          <template #default="scope">
            <el-progress
              :percentage="currentPercent(scope.row)"
              :status="progressStatus(scope.row)"
            />
            <div class="stage-message">
              {{ currentMessage(scope.row) }}
            </div>
          </template>
        </el-table-column>
        <el-table-column
          label="状态"
          width="100"
        >
          <template #default="scope">
            <el-tag :type="statusType(scope.row.status)">
              {{ statusLabel(scope.row.status) }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column
          label="素材"
          width="90"
        >
          <template #default="scope">
            {{ scope.row.stats.datasetCount || '-' }} 张
          </template>
        </el-table-column>
        <el-table-column
          label="操作"
          width="360"
        >
          <template #default="scope">
            <el-button
              link
              type="primary"
              size="small"
              @click="openDetail(scope.row)"
            >
              详情
            </el-button>
            <el-button
              v-if="canRenameJob(scope.row)"
              link
              type="primary"
              size="small"
              @click="openRenameDialog(scope.row)"
            >
              改名
            </el-button>
            <el-button
              v-if="scope.row.status === 'awaiting_confirm'"
              link
              type="success"
              size="small"
              @click="confirmJob(scope.row)"
            >
              确认继续
            </el-button>
            <el-button
              v-if="scope.row.status === 'awaiting_confirm'"
              link
              type="warning"
              size="small"
              @click="recropJob(scope.row)"
            >
              重新裁切
            </el-button>
            <el-button
              v-if="scope.row.status === 'running' || scope.row.status === 'queued'"
              link
              type="warning"
              size="small"
              @click="stopJob(scope.row)"
            >
              停止
            </el-button>
            <el-button
              v-if="scope.row.status === 'failed' || scope.row.status === 'stopped'"
              link
              type="primary"
              size="small"
              @click="retryJob(scope.row)"
            >
              重试
            </el-button>
            <el-button
              link
              type="danger"
              size="small"
              :disabled="scope.row.status === 'running' || scope.row.status === 'queued'"
              @click="removeJob(scope.row)"
            >
              删除
            </el-button>
          </template>
        </el-table-column>
      </el-table>
      <div
        v-if="jobs.length"
        class="queue-pagination"
      >
        <el-pagination
          :current-page="jobPage"
          :page-size="JOB_PAGE_SIZE"
          :total="jobs.length"
          layout="total, prev, pager, next, jumper"
          background
          @current-change="handleJobPageChange"
        />
      </div>
    </el-card>

    <el-drawer
      v-model="detailVisible"
      title="任务详情"
      size="560px"
    >
      <template v-if="detailJob">
        <el-alert
          v-if="detailJob.status === 'awaiting_confirm'"
          class="detail-alert"
          type="warning"
          :closable="false"
          show-icon
          title="素材待人工确认"
        >
          <div class="confirm-tip">
            请检查下方裁切素材，可删除糊图/废图，确认合格后再继续打标与训练（素材下限 {{ detailJob.params.minImages }} 张）。
          </div>
          <div class="confirm-actions">
            <el-button
              type="success"
              size="small"
              @click="confirmJob(detailJob)"
            >
              确认素材合格，继续训练
            </el-button>
            <el-button
              type="warning"
              size="small"
              @click="recropJob(detailJob)"
            >
              重新裁切
            </el-button>
          </div>
        </el-alert>
        <el-alert
          v-if="detailJob.error"
          class="detail-alert"
          type="error"
          :closable="false"
          show-icon
        >
          {{ detailJob.error }}
        </el-alert>
        <el-descriptions
          :column="1"
          border
          size="small"
          class="detail-desc"
        >
          <el-descriptions-item label="项目名">
            {{ detailJob.projectName }}
          </el-descriptions-item>
          <el-descriptions-item label="平台">
            <el-tag
              size="small"
              :type="detailJob.platform === 'dy' ? 'danger' : 'success'"
            >
              {{ platformLabel(detailJob) }}
            </el-tag>
          </el-descriptions-item>
          <el-descriptions-item label="人物昵称">
            {{ detailJob.nickname || '未解析' }}
          </el-descriptions-item>
          <el-descriptions-item label="模型名称">
            <span>{{ effectiveModelPart(detailJob) }}</span>
            <el-button
              v-if="canRenameJob(detailJob)"
              link
              type="primary"
              size="small"
              @click="openRenameDialog(detailJob)"
            >
              修改
            </el-button>
            <el-text
              v-else
              type="info"
              size="small"
            >
              已导出，可在模型管理中重命名
            </el-text>
          </el-descriptions-item>
          <el-descriptions-item label="任务目录">
            <el-button
              link
              type="primary"
              @click="openDir(detailJob.paths.jobDir)"
            >
              打开
            </el-button>
          </el-descriptions-item>
          <el-descriptions-item label="下载素材">
            视频 {{ detailJob.stats.rawVideos }} 个 / 图片 {{ detailJob.stats.rawImages }} 张（失败 {{ detailJob.stats.failedDownloads }} 个作品）
          </el-descriptions-item>
          <el-descriptions-item label="训练素材">
            {{ detailJob.stats.datasetCount }} 张
            <template v-if="detailJob.stats.trimmed">
              （已精简 {{ detailJob.stats.trimmed }} 张）
            </template>
          </el-descriptions-item>
          <el-descriptions-item label="训练进度">
            {{ detailJob.stats.trainStep }}/{{ detailJob.stats.trainTotal }} 步
          </el-descriptions-item>
          <el-descriptions-item
            v-if="detailJob.paths.exportFile"
            label="导出模型"
          >
            <el-button
              link
              type="primary"
              @click="openDir(config.loraExportDir)"
            >
              {{ baseName(detailJob.paths.exportFile) }}
            </el-button>
          </el-descriptions-item>
        </el-descriptions>

        <h4 class="detail-title">
          阶段时间线
        </h4>
        <el-timeline class="stage-timeline">
          <el-timeline-item
            v-for="meta in stageMeta"
            :key="meta.key"
            :type="timelineType(detailJob.stageStatus[meta.key].status)"
            :timestamp="detailJob.stageStatus[meta.key].message || ''"
          >
            {{ meta.label }}
            <el-tag
              size="small"
              :type="statusType(detailJob.stageStatus[meta.key].status)"
              class="stage-tag"
            >
              {{ statusLabel(detailJob.stageStatus[meta.key].status) }}
            </el-tag>
          </el-timeline-item>
        </el-timeline>

        <h4 class="detail-title">
          训练素材（{{ datasetImages.length }}）
          <el-button
            link
            :type="datasetSelectMode ? 'info' : 'primary'"
            size="small"
            @click="toggleDatasetSelectMode"
          >
            {{ datasetSelectMode ? '退出多选' : '多选删图' }}
          </el-button>
          <el-button
            link
            type="primary"
            size="small"
            :loading="datasetLoading"
            @click="loadDataset"
          >
            刷新
          </el-button>
        </h4>
        <div
          v-if="datasetSelectMode"
          class="select-toolbar"
        >
          <el-checkbox
            :model-value="isAllDatasetSelected"
            @change="toggleSelectAllDataset"
          >
            全选
          </el-checkbox>
          <span class="select-count">已选 {{ datasetSelection.length }} 张</span>
          <el-button
            type="danger"
            size="small"
            :disabled="!datasetSelection.length"
            :loading="datasetDeleting"
            @click="deleteSelectedDatasetImages"
          >
            删除选中
          </el-button>
        </div>
        <div class="dataset-grid">
          <div
            v-for="img in datasetImages"
            :key="img.path"
            class="dataset-cell"
            :class="{ 'is-selected': datasetSelectMode && datasetSelection.includes(img.path) }"
            @click="datasetSelectMode && toggleDatasetImage(img)"
          >
            <el-image
              :src="img.thumb"
              fit="cover"
              class="dataset-thumb"
            />
            <el-checkbox
              v-if="datasetSelectMode"
              :model-value="datasetSelection.includes(img.path)"
              class="dataset-check"
              @click.stop
              @change="toggleDatasetImage(img)"
            />
            <el-button
              v-if="!datasetSelectMode"
              class="dataset-delete"
              type="danger"
              size="small"
              circle
              @click="deleteDatasetImage(img)"
            >
              <el-icon><Close /></el-icon>
            </el-button>
          </div>
          <el-text
            v-if="!datasetLoading && !datasetImages.length"
            type="info"
            size="small"
          >
            裁切完成后可在此查看
          </el-text>
        </div>

        <h4 class="detail-title">
          运行日志
        </h4>
        <div class="log-box">
          <div
            v-for="(line, index) in detailJob.logs"
            :key="index"
            class="log-line"
          >
            <span class="log-time">{{ formatTime(line.time) }}</span>
            <span class="log-stage">[{{ stageLabel(line.stage) || line.stage }}]</span>
            <span>{{ line.message }}</span>
          </div>
        </div>
      </template>
    </el-drawer>

    <el-drawer
      v-model="reviewVisible"
      title="批量素材审核"
      size="72%"
    >
      <template v-if="reviewBatches.length">
        <el-alert
          class="detail-alert"
          type="info"
          :closable="false"
          show-icon
          title="逐个人物检查裁切素材，可直接删除糊图/废图；全部合格后点底部按钮统一确认放行训练"
        />
        <div
          v-for="batch in reviewBatches"
          :key="batch.batchId"
          class="review-batch"
        >
          <div
            v-for="job in batch.jobs"
            :key="job.id"
            class="review-job"
          >
            <div class="review-job-head">
              <div>
                <span class="job-name">{{ job.projectName }}</span>
                <span class="job-nickname">{{ job.nickname || '未解析' }}</span>
                <el-tag
                  :type="reviewCount(job) < job.params.minImages ? 'danger' : 'success'"
                  size="small"
                  class="stage-tag"
                >
                  {{ reviewCount(job) }} 张 / 下限 {{ job.params.minImages }}
                </el-tag>
              </div>
              <div>
                <el-button
                  link
                  type="primary"
                  size="small"
                  @click="openDir(job.paths.datasetDir)"
                >
                  打开目录
                </el-button>
                <el-button
                  link
                  :type="reviewSelectMode[job.id] ? 'info' : 'primary'"
                  size="small"
                  @click="toggleReviewSelectMode(job)"
                >
                  {{ reviewSelectMode[job.id] ? '退出多选' : '多选删图' }}
                </el-button>
                <el-button
                  link
                  type="warning"
                  size="small"
                  @click="recropJob(job)"
                >
                  重新裁切
                </el-button>
              </div>
            </div>
            <div
              v-if="reviewSelectMode[job.id]"
              class="select-toolbar"
            >
              <el-checkbox
                :model-value="isAllReviewSelected(job)"
                @change="toggleSelectAllReview(job)"
              >
                全选
              </el-checkbox>
              <span class="select-count">已选 {{ reviewSelectedCount(job) }} 张</span>
              <el-button
                type="danger"
                size="small"
                :disabled="!reviewSelectedCount(job)"
                :loading="reviewDeleting[job.id]"
                @click="deleteSelectedReviewImages(job)"
              >
                删除选中
              </el-button>
            </div>
            <div
              v-if="reviewLoading[job.id]"
              class="review-loading"
            >
              素材加载中…
            </div>
            <div
              v-else-if="!reviewCount(job)"
              class="review-loading"
            >
              暂无素材
            </div>
            <div class="dataset-grid">
              <div
                v-for="img in reviewImages[job.id] || []"
                :key="img.path"
                class="dataset-cell"
                :class="{ 'is-selected': reviewSelectMode[job.id] && (reviewSelection[job.id] || []).includes(img.path) }"
                @click="reviewSelectMode[job.id] && toggleReviewImage(job, img)"
              >
                <el-image
                  :src="img.thumb"
                  fit="cover"
                  class="dataset-thumb"
                />
                <el-checkbox
                  v-if="reviewSelectMode[job.id]"
                  :model-value="(reviewSelection[job.id] || []).includes(img.path)"
                  class="dataset-check"
                  @click.stop
                  @change="toggleReviewImage(job, img)"
                />
                <el-button
                  v-if="!reviewSelectMode[job.id]"
                  class="dataset-delete"
                  type="danger"
                  size="small"
                  circle
                  @click="deleteReviewImage(job, img)"
                >
                  <el-icon><Close /></el-icon>
                </el-button>
              </div>
            </div>
          </div>
        </div>
      </template>
      <el-empty
        v-else
        description="没有待确认的任务"
      />
      <template #footer>
        <div class="review-footer">
          <el-text
            v-if="hasReviewUnderLimit"
            type="danger"
            size="small"
          >
            有任务素材低于下限，需补回素材或重新裁切后才能统一确认
          </el-text>
          <el-text
            v-else
            type="info"
            size="small"
          >
            将一次性确认 {{ awaitingJobs.length }} 个任务、共 {{ totalReviewImages }} 张素材
          </el-text>
          <el-button
            type="primary"
            :disabled="hasReviewUnderLimit || !awaitingJobs.length"
            :loading="confirming"
            @click="confirmAllBatches"
          >
            全部确认，开始训练
          </el-button>
        </div>
      </template>
    </el-drawer>

    <el-dialog
      v-model="renameDialogVisible"
      title="自定义模型名称"
      width="460px"
    >
      <el-alert
        type="info"
        :closable="false"
        show-icon
        title="导出文件名为 qwen_image21_lora_&lt;名称&gt;.safetensors；留空保存则使用抓取到的人物昵称"
      />
      <el-input
        v-model="renameValue"
        class="rename-input"
        placeholder="输入自定义模型名称（无需前后缀和 .safetensors）"
        @keyup.enter="confirmRename"
      />
      <div class="rename-preview">
        预览：qwen_image21_lora_{{ renameValue.trim() || '（人物昵称）' }}.safetensors
      </div>
      <template #footer>
        <el-button @click="renameDialogVisible = false">
          取消
        </el-button>
        <el-button
          type="primary"
          :loading="renaming"
          @click="confirmRename"
        >
          保存
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script>
import {
    selectDirectory,
    getXhsLoginStatus,
    xhsLogin,
    xhsLogout,
    getLoraBatchConfig,
    setLoraBatchConfig,
    listLoraBatchJobs,
    createLoraBatchJobs,
    confirmLoraBatchJobs,
    stopLoraBatchJob,
    retryLoraBatchJob,
    removeLoraBatchJob,
    confirmLoraBatchJob,
    recropLoraBatchJob,
    renameLoraBatchJob,
    openLoraBatchDir,
    listSmartCutImages,
    deleteSmartCutFile,
    deleteSmartCutFiles,
    pauseAllLoraBatchJobs,
    resumeAllLoraBatchJobs,
} from '@/render/common/ipcUtil';
import { RenderReceiveEvents } from '@/common/eventConst';
import {
    DEFAULT_TOTAL_STEPS,
    MIN_TOTAL_STEPS,
    MAX_TOTAL_STEPS,
} from '@/render/common/loraTrainParams';

const stageMeta = [
    { key: 'download', label: '素材下载' },
    { key: 'crop', label: '智能裁切' },
    { key: 'caption', label: '提示词打标' },
    { key: 'precache', label: '预缓存' },
    { key: 'train', label: '模型训练' },
    { key: 'export', label: '导出模型' },
    { key: 'preview', label: '预览生图' },
];

const JOB_PAGE_SIZE = 20;

export default {
    name: 'LoraBatchTrain',
    data() {
        return {
            stageMeta,
            config: { workspaceDir: '', loraExportDir: '' },
            xhsStatus: { loggedIn: false, nickname: '' },
            xhsLogging: false,
            form: {
                profileUrlText: '',
                projectName: '',
                taskMode: 'multi',
                totalSteps: DEFAULT_TOTAL_STEPS,
            },
            MIN_TOTAL_STEPS,
            MAX_TOTAL_STEPS,
            creating: false,
            jobs: [],
            JOB_PAGE_SIZE,
            jobPage: 1,
            pollTimer: null,
            detailVisible: false,
            detailJobId: '',
            datasetImages: [],
            datasetLoading: false,
            reviewVisible: false,
            reviewImages: {},
            reviewLoading: {},
            reviewSelectMode: {},
            reviewSelection: {},
            reviewDeleting: {},
            confirming: false,
            datasetSelectMode: false,
            datasetSelection: [],
            datasetDeleting: false,
            renameDialogVisible: false,
            renameTargetId: '',
            renameValue: '',
            renaming: false,
            paramTags: [
                '下载作品 15 个',
                '视频抽帧 3 张',
                '素材 20~40 张',
                '训练步数可调（默认 1000）',
                'rank32 / alpha16',
            ],
        };
    },
    computed: {
        detailJob() {
            return this.jobs.find((job) => job.id === this.detailJobId) || null;
        },
        awaitingJobs() {
            return this.jobs.filter((job) => job.status === 'awaiting_confirm');
        },
        reviewBatches() {
            const map = new Map();
            this.awaitingJobs.forEach((job) => {
                if (!map.has(job.batchId)) map.set(job.batchId, []);
                map.get(job.batchId).push(job);
            });
            return Array.from(map, ([batchId, jobs]) => ({ batchId, jobs }));
        },
        totalReviewImages() {
            return this.awaitingJobs.reduce((sum, job) => sum + this.reviewCount(job), 0);
        },
        hasReviewUnderLimit() {
            return this.awaitingJobs
                .some((job) => this.reviewCount(job) < job.params.minImages);
        },
        activeJobs() {
            return this.jobs.filter((job) => job.status === 'running' || job.status === 'queued');
        },
        stoppedJobs() {
            return this.jobs.filter((job) => job.status === 'stopped');
        },
        isAllDatasetSelected() {
            return !!this.datasetImages.length
                && this.datasetSelection.length === this.datasetImages.length;
        },
        pagedJobs() {
            const start = (this.jobPage - 1) * this.JOB_PAGE_SIZE;
            return this.jobs.slice(start, start + this.JOB_PAGE_SIZE);
        },
        linkInputPlaceholder() {
            return this.form.taskMode === 'single'
                ? `粘贴多个小红书/抖音作品链接，每行一个，将合并下载为一条训练任务，例如：
https://www.xiaohongshu.com/explore/xxxx
https://v.douyin.com/yyyy/`
                : `粘贴小红书或抖音主页分享文案或链接，每行一个人物即可批量创建，例如：
https://xhslink.cn/o/xxxx
https://v.douyin.com/yyyy/`;
        },
        flowTip() {
            return this.form.taskMode === 'single'
                ? `流程：下载你输入的多个作品 → 抽帧头部裁切（20~40 张）→ 人工确认 → 打标 → 预缓存 → 训练 ${this.form.totalSteps} 步 → 导出 → 自动生图预览打标`
                : `流程：批量下载（每人 15 个作品）→ 抽帧头部裁切（20~40 张）→ 集中人工确认 → 打标 → 预缓存 → 训练 ${this.form.totalSteps} 步 → 导出 → 自动生图预览打标`;
        },
    },
    watch: {
        awaitingJobs(jobs) {
            if (!this.reviewVisible) return;
            jobs.forEach((job) => {
                if (!(job.id in this.reviewImages)) {
                    this.loadReviewImages(job);
                }
            });
        },
        'jobs.length': function onJobsLengthChange(length) {
            const maxPage = Math.max(1, Math.ceil(length / this.JOB_PAGE_SIZE));
            if (this.jobPage > maxPage) {
                this.jobPage = maxPage;
            }
        },
    },
    mounted() {
        this.loadConfig();
        this.loadJobs();
        this.refreshXhsLoginStatus();
        window.ipcRenderer.on(RenderReceiveEvents.LORA_BATCH_PROGRESS, this.onProgress);
    },
    activated() {
        // keep-alive 缓存下切回标签时主动重连状态, 避免推送事件丢失导致界面停在旧阶段
        this.loadJobs();
        this.syncPolling();
    },
    deactivated() {
        this.stopPolling();
    },
    beforeUnmount() {
        this.stopPolling();
        window.ipcRenderer.removeListener(
            RenderReceiveEvents.LORA_BATCH_PROGRESS,
            this.onProgress,
        );
    },
    methods: {
        async loadConfig() {
            try {
                this.config = await getLoraBatchConfig();
            } catch (err) {
                this.$message.error(`配置加载失败：${err.message || err}`);
            }
        },
        async selectWorkspace() {
            const ret = await selectDirectory(this.config.workspaceDir);
            if (ret && !ret.canceled && ret.filePaths && ret.filePaths[0]) {
                this.config.workspaceDir = ret.filePaths[0];
                await setLoraBatchConfig({ workspaceDir: this.config.workspaceDir });
                this.$message.success('工作区目录已保存');
            }
        },
        async selectExportDir() {
            const ret = await selectDirectory(this.config.loraExportDir);
            if (ret && !ret.canceled && ret.filePaths && ret.filePaths[0]) {
                this.config.loraExportDir = ret.filePaths[0];
                await setLoraBatchConfig({ loraExportDir: this.config.loraExportDir });
                this.$message.success('LoRA 导出目录已保存');
            }
        },
        async refreshXhsLoginStatus() {
            try {
                this.xhsStatus = await getXhsLoginStatus();
            } catch (err) {
                console.error('小红书登录状态获取失败:', err);
            }
        },
        async handleXhsLogin() {
            this.xhsLogging = true;
            try {
                const ret = await xhsLogin();
                if (ret && ret.loggedIn) {
                    this.$message.success('小红书登录成功');
                } else if (ret && ret.errorMsg) {
                    this.$message.info(ret.errorMsg);
                }
                await this.refreshXhsLoginStatus();
            } catch (err) {
                this.$message.error(`登录异常: ${err.message || err}`);
            } finally {
                this.xhsLogging = false;
            }
        },
        async handleXhsLogout() {
            await xhsLogout();
            await this.refreshXhsLoginStatus();
            this.$message.success('已退出小红书登录');
        },
        fillSuggestName() {
            const d = new Date();
            const pad = (n) => String(n).padStart(2, '0');
            this.form.projectName = `face_${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
        },
        platformLabel(job) {
            if (job.platform === 'dy') return '抖音';
            if (job.platform === 'mixed') return '混合';
            return '小红书';
        },
        // 导出阶段未开始才允许改名, 导出后改名请走模型管理的重命名功能
        canRenameJob(job) {
            const exportState = job && job.stageStatus && job.stageStatus.export;
            return !!exportState && exportState.status === 'pending';
        },
        effectiveModelPart(job) {
            return (job.modelName || '').trim() || job.nickname || job.projectName;
        },
        openRenameDialog(job) {
            if (!this.canRenameJob(job)) return;
            this.renameTargetId = job.id;
            this.renameValue = job.modelName || '';
            this.renameDialogVisible = true;
        },
        async confirmRename() {
            const value = this.renameValue.trim();
            const illegal = /[\\/:*?"<>|＼／：＊？＂＜＞｜]/;
            if (value && illegal.test(value)) {
                this.$message.warning('名称包含非法字符（\\ / : * ? " < > |），请修改后重试');
                return;
            }
            this.renaming = true;
            try {
                await renameLoraBatchJob(this.renameTargetId, value);
                this.$message.success('模型名称已更新');
                this.renameDialogVisible = false;
                await this.loadJobs();
            } catch (err) {
                this.$message.error(`修改失败：${err.message || err}`);
            } finally {
                this.renaming = false;
            }
        },
        async createJob() {
            if (!this.form.profileUrlText.trim()) {
                this.$message.warning(this.form.taskMode === 'single'
                    ? '请先粘贴小红书或抖音作品链接'
                    : '请先粘贴小红书或抖音主页链接');
                return;
            }
            if (this.form.taskMode === 'single' && !this.form.projectName.trim()) {
                this.$message.warning('单任务模式需要填写项目名');
                return;
            }
            this.creating = true;
            try {
                const ret = await createLoraBatchJobs({
                    profileUrlText: this.form.profileUrlText,
                    projectName: this.form.projectName,
                    totalSteps: this.form.totalSteps,
                    taskMode: this.form.taskMode,
                });
                const count = (ret.jobs || []).length;
                this.$message.success(this.form.taskMode === 'single'
                    ? '单任务模式训练任务已创建，作品下载裁切完成后请人工确认'
                    : `已创建 ${count} 个训练任务，裁切完成后请在批量审核中统一确认`);
                if (ret.errors && ret.errors.length) {
                    this.$message.warning(ret.errors.join('；'));
                }
                this.form.profileUrlText = '';
                this.form.projectName = '';
                this.form.taskMode = 'multi';
                this.form.totalSteps = DEFAULT_TOTAL_STEPS;
                this.jobPage = 1;
                await this.loadJobs();
            } catch (err) {
                this.$message.error(`创建失败：${err.message || err}`);
            } finally {
                this.creating = false;
            }
        },
        async loadJobs() {
            try {
                this.jobs = await listLoraBatchJobs();
            } catch (err) {
                this.$message.error(`任务列表加载失败：${err.message || err}`);
            }
            this.syncPolling();
        },
        handleJobPageChange(page) {
            this.jobPage = page;
        },
        syncPolling() {
            const hasActive = this.jobs.some(
                (job) => job.status === 'queued' || job.status === 'running',
            );
            if (hasActive && !this.pollTimer) {
                this.pollTimer = setInterval(() => this.loadJobs(), 5000);
            } else if (!hasActive) {
                this.stopPolling();
            }
        },
        stopPolling() {
            if (this.pollTimer) {
                clearInterval(this.pollTimer);
                this.pollTimer = null;
            }
        },
        async pauseAllJobs() {
            const count = this.activeJobs.length;
            if (!count) return;
            try {
                await this.$confirm(
                    `确认一键暂停 ${count} 个任务？运行中的任务会在当前步骤安全退出，排队中的任务直接挂起，之后可一键恢复。`,
                    '一键暂停',
                    { type: 'warning', confirmButtonText: '暂停全部' },
                );
            } catch (err) {
                if (err === 'cancel') return;
                throw err;
            }
            try {
                const ret = await pauseAllLoraBatchJobs();
                this.$message.success(`已暂停/请求停止 ${ret.count} 个任务`);
                await this.loadJobs();
            } catch (err) {
                this.$message.error(err.message || err);
            }
        },
        async resumeAllJobs() {
            const count = this.stoppedJobs.length;
            if (!count) return;
            try {
                await this.$confirm(
                    `确认一键恢复 ${count} 个已暂停的任务？已完成的阶段不会重跑，任务从断点阶段继续。`,
                    '一键恢复',
                    { type: 'warning', confirmButtonText: '恢复全部' },
                );
            } catch (err) {
                if (err === 'cancel') return;
                throw err;
            }
            try {
                const ret = await resumeAllLoraBatchJobs();
                this.$message.success(`已恢复 ${ret.count} 个任务，重新排队执行`);
                await this.loadJobs();
            } catch (err) {
                this.$message.error(err.message || err);
            }
        },
        onProgress(payload) {
            if (payload.type === 'remove') {
                this.jobs = this.jobs.filter((job) => job.id !== payload.jobId);
                this.syncPolling();
                return;
            }
            if (!payload.job) return;
            const index = this.jobs.findIndex((job) => job.id === payload.jobId);
            if (index === -1) {
                this.jobs.unshift(payload.job);
            } else {
                this.jobs.splice(index, 1, payload.job);
            }
            this.syncPolling();
        },
        async stopJob(job) {
            try {
                await stopLoraBatchJob(job.id);
                this.$message.success('已请求停止任务');
            } catch (err) {
                this.$message.error(err.message || err);
            }
        },
        async retryJob(job) {
            try {
                await retryLoraBatchJob(job.id);
                this.$message.success('任务已重新入队，将从断点阶段继续');
                await this.loadJobs();
            } catch (err) {
                this.$message.error(err.message || err);
            }
        },
        async confirmJob(job) {
            try {
                await this.$confirm('确认当前裁切素材合格，继续打标与训练？', '人工确认', {
                    type: 'warning',
                    confirmButtonText: '确认继续',
                });
                await confirmLoraBatchJob(job.id);
                this.$message.success('已确认，任务继续执行');
                await this.loadJobs();
            } catch (err) {
                if (err !== 'cancel') this.$message.error(err.message || err);
            }
        },
        async recropJob(job) {
            try {
                await this.$confirm('将清空当前裁切素材并从智能裁切阶段重新执行，下载的原始素材保留。确认重新裁切？', '重新裁切', {
                    type: 'warning',
                    confirmButtonText: '重新裁切',
                });
                await recropLoraBatchJob(job.id);
                this.$message.success('已重新入队，将重新裁切');
                this.datasetImages = [];
                if (this.reviewVisible) {
                    this.reviewImages = { ...this.reviewImages, [job.id]: [] };
                }
                await this.loadJobs();
            } catch (err) {
                if (err !== 'cancel') this.$message.error(err.message || err);
            }
        },
        async removeJob(job) {
            try {
                await this.$confirm(`删除任务记录 ${job.projectName}？磁盘上的素材文件不会被删除`, '确认', {
                    type: 'warning',
                });
                await removeLoraBatchJob(job.id);
                if (this.detailJobId === job.id) {
                    this.detailVisible = false;
                    this.detailJobId = '';
                }
                await this.loadJobs();
            } catch (err) {
                if (err !== 'cancel') this.$message.error(err.message || err);
            }
        },
        reviewCount(job) {
            return (this.reviewImages[job.id] || []).length;
        },
        async openReview() {
            this.reviewVisible = true;
            this.reviewImages = {};
            this.reviewLoading = {};
            this.reviewSelectMode = {};
            this.reviewSelection = {};
            this.reviewDeleting = {};
            await Promise.all(this.awaitingJobs.map((job) => this.loadReviewImages(job)));
        },
        async loadReviewImages(job) {
            this.reviewLoading = { ...this.reviewLoading, [job.id]: true };
            try {
                const ret = await listSmartCutImages(job.paths.datasetDir);
                this.reviewImages = {
                    ...this.reviewImages,
                    [job.id]: (ret && ret.images) || [],
                };
                if (!this.reviewSelection[job.id]) {
                    this.reviewSelection = { ...this.reviewSelection, [job.id]: [] };
                }
            } catch (err) {
                this.$message.error(`素材读取失败：${err.message || err}`);
            } finally {
                this.reviewLoading = { ...this.reviewLoading, [job.id]: false };
            }
        },
        toggleReviewSelectMode(job) {
            const enabled = !this.reviewSelectMode[job.id];
            this.reviewSelectMode = { ...this.reviewSelectMode, [job.id]: enabled };
            this.reviewSelection = { ...this.reviewSelection, [job.id]: [] };
        },
        reviewSelectedCount(job) {
            return (this.reviewSelection[job.id] || []).length;
        },
        isAllReviewSelected(job) {
            const images = this.reviewImages[job.id] || [];
            return !!images.length && this.reviewSelectedCount(job) === images.length;
        },
        toggleReviewImage(job, img) {
            const current = this.reviewSelection[job.id] || [];
            const next = current.includes(img.path)
                ? current.filter((filePath) => filePath !== img.path)
                : [...current, img.path];
            this.reviewSelection = { ...this.reviewSelection, [job.id]: next };
        },
        toggleSelectAllReview(job) {
            const images = this.reviewImages[job.id] || [];
            const next = this.isAllReviewSelected(job) ? [] : images.map((img) => img.path);
            this.reviewSelection = { ...this.reviewSelection, [job.id]: next };
        },
        async deleteSelectedReviewImages(job) {
            // 展开为纯数组: Vue 响应式数组是 Proxy, 直接走 IPC 结构化克隆会抛
            // "An object could not be cloned"
            const paths = [...(this.reviewSelection[job.id] || [])];
            if (!paths.length) return;
            try {
                await this.$confirm(`确认删除选中的 ${paths.length} 张素材？`, '批量删除', {
                    type: 'warning',
                    confirmButtonText: '删除',
                });
            } catch (err) {
                if (err === 'cancel') return;
                throw err;
            }
            this.reviewDeleting = { ...this.reviewDeleting, [job.id]: true };
            try {
                const ret = await deleteSmartCutFiles(paths, job.paths.datasetDir);
                if (ret.failed && ret.failed.length) {
                    this.$message.warning(`部分素材删除失败：${ret.failed.length} 张`);
                } else {
                    this.$message.success(`已删除 ${(ret.deleted || []).length} 张素材`);
                }
                this.reviewSelection = { ...this.reviewSelection, [job.id]: [] };
                await this.loadReviewImages(job);
                await this.loadJobs();
            } catch (err) {
                this.$message.error(err.message || err);
            } finally {
                this.reviewDeleting = { ...this.reviewDeleting, [job.id]: false };
            }
        },
        async deleteReviewImage(job, img) {
            try {
                await this.$confirm(`删除素材 ${img.name}？`, '确认', { type: 'warning' });
                await deleteSmartCutFile(img.path, job.paths.datasetDir);
                await this.loadReviewImages(job);
                await this.loadJobs();
            } catch (err) {
                if (err !== 'cancel') this.$message.error(err.message || err);
            }
        },
        async confirmAllBatches() {
            if (this.hasReviewUnderLimit) {
                this.$message.warning('有任务素材低于下限，请先补回素材或重新裁切');
                return;
            }
            try {
                await this.$confirm(
                    `确认 ${this.awaitingJobs.length} 个任务的素材合格，并开始串行训练？`,
                    '批量确认',
                    { type: 'warning', confirmButtonText: '全部确认，开始训练' },
                );
            } catch (err) {
                if (err === 'cancel') return;
                throw err;
            }
            this.confirming = true;
            try {
                for (const batch of this.reviewBatches) {
                    await confirmLoraBatchJobs(batch.batchId);
                }
                this.$message.success('已全部确认，训练任务开始排队执行');
                this.reviewVisible = false;
                await this.loadJobs();
            } catch (err) {
                this.$message.error(err.message || err);
            } finally {
                this.confirming = false;
            }
        },
        async openDetail(job) {
            this.detailJobId = job.id;
            this.detailVisible = true;
            this.datasetImages = [];
            this.datasetSelectMode = false;
            this.datasetSelection = [];
            await this.loadDataset();
        },
        async loadDataset() {
            if (!this.detailJob || !this.detailJob.paths.datasetDir) return;
            this.datasetLoading = true;
            try {
                const ret = await listSmartCutImages(this.detailJob.paths.datasetDir);
                this.datasetImages = (ret && ret.images) || [];
            } catch (err) {
                this.$message.error(`素材读取失败：${err.message || err}`);
            } finally {
                this.datasetLoading = false;
            }
        },
        async deleteDatasetImage(img) {
            try {
                await this.$confirm(`删除素材 ${img.name}？`, '确认', { type: 'warning' });
                await deleteSmartCutFile(img.path, this.detailJob.paths.datasetDir);
                this.$message.success('已删除');
                await this.loadDataset();
                await this.loadJobs();
                if (this.detailJob) {
                    this.detailJob.stats.datasetCount = this.datasetImages.length;
                }
            } catch (err) {
                if (err !== 'cancel') this.$message.error(err.message || err);
            }
        },
        toggleDatasetSelectMode() {
            this.datasetSelectMode = !this.datasetSelectMode;
            this.datasetSelection = [];
        },
        toggleDatasetImage(img) {
            if (this.datasetSelection.includes(img.path)) {
                this.datasetSelection = this.datasetSelection.filter((filePath) => filePath !== img.path);
            } else {
                this.datasetSelection = [...this.datasetSelection, img.path];
            }
        },
        toggleSelectAllDataset() {
            this.datasetSelection = this.isAllDatasetSelected
                ? []
                : this.datasetImages.map((img) => img.path);
        },
        async deleteSelectedDatasetImages() {
            const paths = [...this.datasetSelection];
            if (!paths.length) return;
            try {
                await this.$confirm(`确认删除选中的 ${paths.length} 张素材？`, '批量删除', {
                    type: 'warning',
                    confirmButtonText: '删除',
                });
            } catch (err) {
                if (err === 'cancel') return;
                throw err;
            }
            this.datasetDeleting = true;
            try {
                const ret = await deleteSmartCutFiles(paths, this.detailJob.paths.datasetDir);
                if (ret.failed && ret.failed.length) {
                    this.$message.warning(`部分素材删除失败：${ret.failed.length} 张`);
                } else {
                    this.$message.success(`已删除 ${(ret.deleted || []).length} 张素材`);
                }
                this.datasetSelection = [];
                await this.loadDataset();
                await this.loadJobs();
                if (this.detailJob) {
                    this.detailJob.stats.datasetCount = this.datasetImages.length;
                }
            } catch (err) {
                this.$message.error(err.message || err);
            } finally {
                this.datasetDeleting = false;
            }
        },
        async openDir(dir) {
            if (!dir) return;
            try {
                const ret = await openLoraBatchDir(dir);
                if (ret && !ret.success) {
                    this.$message.error(`打开目录失败：${ret.error || '未知错误'}`);
                }
            } catch (err) {
                this.$message.error(`打开目录失败：${err.message || err}`);
            }
        },
        baseName(filePath) {
            return filePath.split(/[\\/]/).pop();
        },
        stageLabel(key) {
            const meta = this.stageMeta.find((item) => item.key === key);
            return meta ? meta.label : '';
        },
        currentPercent(job) {
            if (job.status === 'done') return 100;
            if (!job.stage || !job.stageStatus[job.stage]) return 0;
            return job.stageStatus[job.stage].percent || 0;
        },
        currentMessage(job) {
            if (job.status === 'done') return '全部完成';
            if (job.status === 'awaiting_confirm') return '裁切完成，等待人工确认素材';
            if (!job.stage || !job.stageStatus[job.stage]) return job.error || '排队等待中';
            return job.stageStatus[job.stage].message || '';
        },
        progressStatus(job) {
            if (job.status === 'done') return 'success';
            if (job.status === 'failed') return 'exception';
            if (job.status === 'stopped' || job.status === 'awaiting_confirm') return 'warning';
            return undefined;
        },
        timelineType(stageStatus) {
            const map = {
                done: 'success',
                running: 'primary',
                failed: 'danger',
                stopped: 'warning',
                pending: 'info',
            };
            return map[stageStatus] || 'info';
        },
        statusType(status) {
            const map = {
                queued: 'info',
                running: 'primary',
                done: 'success',
                failed: 'danger',
                stopped: 'warning',
                awaiting_confirm: 'warning',
                pending: 'info',
            };
            return map[status] || 'info';
        },
        statusLabel(status) {
            const map = {
                queued: '排队中',
                running: '进行中',
                done: '已完成',
                failed: '失败',
                stopped: '已停止',
                awaiting_confirm: '待确认',
                pending: '待执行',
            };
            return map[status] || status;
        },
        formatTime(ts) {
            const d = new Date(ts);
            const pad = (n) => String(n).padStart(2, '0');
            return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
        },
    },
};
</script>

<style lang="scss" scoped>
.lora-batch-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.section-card {
  margin: 0;
}
.queue-pagination {
  display: flex;
  justify-content: flex-end;
  margin-top: 14px;
}
.card-header {
  display: flex;
  align-items: center;
  gap: 8px;
}
.dir-row {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
}
.dir-input {
  flex: 1;
  min-width: 0;
}
.select-folder {
  cursor: pointer;
}
.xhs-login-row,
.project-row,
.params-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;
}
.mode-switch {
  margin: 4px 0 12px;
}
.login-label {
  color: #606266;
  font-size: 14px;
}
.project-input {
  width: 280px;
}
.steps-input {
  width: 140px;
}
.params-row {
  margin-top: 4px;
}
.action-row {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 8px;
}
.job-name {
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
}
.platform-tag {
  flex: none;
}
.job-nickname {
  color: #909399;
  font-size: 12px;
}
.model-name-tag {
  margin-left: 6px;
}
.rename-input {
  margin-top: 12px;
}
.rename-preview {
  margin-top: 8px;
  color: #606266;
  font-size: 12px;
  word-break: break-all;
}
.stage-message {
  color: #909399;
  font-size: 12px;
  margin-top: 2px;
}
.detail-alert,
.detail-desc {
  margin-bottom: 16px;
}
.confirm-tip {
  margin-bottom: 10px;
}
.confirm-actions {
  display: flex;
  gap: 10px;
}
.review-entry-card {
  border-left: 4px solid #e6a23c;
}
.review-entry {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.review-entry-title {
  font-weight: 600;
  margin-bottom: 4px;
}
.review-entry-desc {
  color: #909399;
  font-size: 12px;
}
.review-batch {
  display: flex;
  flex-direction: column;
  gap: 24px;
}
.review-job {
  border: 1px solid #ebeef5;
  border-radius: 8px;
  padding: 14px;
}
.review-job-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}
.review-loading {
  color: #909399;
  font-size: 13px;
  padding: 12px 0;
}
.review-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.detail-title {
  margin: 16px 0 12px;
  font-size: 15px;
}
.stage-tag {
  margin-left: 8px;
}
.dataset-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}
.dataset-cell {
  position: relative;
  width: 96px;
  height: 96px;
}
.dataset-cell.is-selected {
  cursor: pointer;
}
.dataset-thumb {
  width: 96px;
  height: 96px;
  border-radius: 6px;
  border: 1px solid #ebeef5;
}
.dataset-cell.is-selected .dataset-thumb {
  border: 2px solid #409eff;
  box-shadow: 0 0 6px rgba(64, 158, 255, 0.45);
}
.dataset-check {
  position: absolute;
  top: 2px;
  left: 2px;
  z-index: 1;
  height: 20px;
}
.select-toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 8px 0 10px;
  padding: 8px 12px;
  background: #f4f6fa;
  border-radius: 6px;
}
.select-count {
  color: #606266;
  font-size: 13px;
}
.dataset-delete {
  position: absolute;
  top: 2px;
  right: 2px;
  padding: 2px;
}
.log-box {
  max-height: 320px;
  overflow: auto;
  background: #1e1e1e;
  border-radius: 6px;
  padding: 10px 12px;
}
.log-line {
  color: #d4d4d4;
  font-size: 12px;
  line-height: 1.8;
  word-break: break-all;
}
.log-time {
  color: #858585;
  margin-right: 6px;
}
.log-stage {
  color: #4ec9b0;
  margin-right: 6px;
}
</style>
