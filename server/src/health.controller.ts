import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { Public } from './common/decorators/index.js';

@ApiTags('通用')
@Controller('health')
export class HealthController {
  /** 探活接口：给 nginx / docker healthcheck 用，不需要登录。 */
  @Get()
  @Public()
  @ApiOperation({ summary: '健康检查' })
  health(): { status: 'ok'; timestamp: string; uptime: number } {
    return {
      status: 'ok',
      timestamp: new Date().toISOString(),
      uptime: Math.round(process.uptime()),
    };
  }
}
