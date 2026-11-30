import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'nnfs:isPublic';

/**
 * 标在 controller 或 handler 上：跳过登录校验。
 *
 * 守卫是全局注册的（默认全部要求登录），所以「开放接口」必须显式声明，
 * 漏标只会导致接口打不开，不会导致接口裸奔。
 */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
