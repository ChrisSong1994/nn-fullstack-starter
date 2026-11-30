/**
 * 请求上下文（`AsyncLocalStorage`）。
 *
 * 存在的理由：日志要带 `requestId` 才能把「一次请求」散落在各处的行串起来。
 * 如果一路当参数往下传，每个 service 方法都得多个入参；放在 ALS 里，中间件在入口写一次，
 * winston 的 format 在落盘时读一次，业务代码零感知。
 *
 * 它只承载 `requestId`：用户身份在 `request.user` 上（AuthGuard 写），
 * 访问日志直接读那边，不必让守卫反向依赖日志模块。
 */
import { AsyncLocalStorage } from 'node:async_hooks';

export interface RequestContext {
  /** 请求 ID：入站的 `X-Request-Id` 优先，没有则生成一个。 */
  requestId: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

/**
 * 在请求上下文里执行 `fn`。
 *
 * 注意要在 `next()` **之前** 调、并且把 `next` 作为 `fn` 传进去 —— ALS 的绑定发生在
 * 异步资源创建的时刻，只有这样才能让后续的守卫/控制器/服务的日志都继承到它。
 */
export function runWithRequestContext<T>(context: RequestContext, fn: () => T): T {
  return storage.run(context, fn);
}

/** 当前请求的上下文；不在请求里（启动阶段、定时任务、seed）返回 undefined。 */
export function currentRequestContext(): RequestContext | undefined {
  return storage.getStore();
}
