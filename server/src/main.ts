import { Logger } from '@nestjs/common';

import { createApp } from './bootstrap.js';

async function bootstrap(): Promise<void> {
  const { app, env } = await createApp();
  const port = env.get('PORT');
  await app.listen(port);
  new Logger('Bootstrap').log(`API 已启动：http://localhost:${port}/api`);
}

await bootstrap();
