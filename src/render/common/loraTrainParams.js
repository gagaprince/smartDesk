// 与服务端 jobStore 的 DEFAULT_PARAMS / 步数边界保持一致,
// 单独放渲染层是因为 jobStore 依赖 electron, 不能打进前端包
export const DEFAULT_TOTAL_STEPS = 1000;
export const MIN_TOTAL_STEPS = 100;
export const MAX_TOTAL_STEPS = 10000;
