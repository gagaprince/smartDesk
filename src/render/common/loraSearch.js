import { match } from 'pinyin-pro';

// 自训练 LoRA 的固定文件名前缀, 搜索时剔除, 避免每个模型都被 q / l 之类的字母命中
const FIXED_PREFIX = 'qwen_image21_lora_';
const MODEL_SUFFIXES = ['.safetensors', '.ckpt', '.pt', '.pth', '.bin'];

// 把模型名整理为可搜索文本: 去目录、去模型后缀、去固定前缀
// 例: qwen/selftrain/qwen_image21_lora_金金.safetensors -> 金金
export const toSearchableName = (name) => {
    const base = String(name || '').split(/[\\/]/).pop();
    let text = base;
    const lower = text.toLowerCase();
    const suffix = MODEL_SUFFIXES.find((item) => lower.endsWith(item));
    if (suffix) {
        text = text.slice(0, -suffix.length);
    }
    if (text.startsWith(FIXED_PREFIX)) {
        text = text.slice(FIXED_PREFIX.length);
    }
    return text;
};

// 关键字匹配: 先做普通包含匹配(英文/数字), 再走拼音匹配(全拼与首字母, 如 金金 可被 j/jin 命中)
export const matchLoraKeyword = (name, keyword) => {
    const kw = String(keyword || '').trim().toLowerCase();
    if (!kw) return true;
    const searchable = toSearchableName(name);
    if (searchable.toLowerCase().includes(kw)) return true;
    return Boolean(match(searchable, kw));
};

// A-Z 字母快捷筛选条
export const LETTER_FILTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
