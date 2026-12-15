import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { DatabaseService } from './database.service';

@ApiTags('Health & Readiness (V2.4)')
@Controller('health')
export class HealthController {
  private readonly startedAt = new Date().toISOString();

  constructor(private readonly db: DatabaseService) {}

  @Get()
  liveness() {
    return {
      status: 'ok',
      service: 'kaamsetu-api',
      version: '2.4.0',
      started_at: this.startedAt,
      uptime_seconds: Math.round(process.uptime()),
      demo_adapters_enabled: process.env.ENABLE_DEMO_ADAPTERS !== 'false',
    };
  }

  @Get('ready')
  async readiness() {
    try {
      const [ping, mig, outbox, dlq] = await Promise.all([
        this.db.oneOrNull<{ now: string }>(`SELECT NOW()::text AS now`),
        this.db.oneOrNull<{ filename: string; count: number }>(
          `SELECT MAX(filename) AS filename, COUNT(*)::int AS count FROM schema_migrations`,
        ),
        this.db.oneOrNull<{ pending: number }>(
          `SELECT COUNT(*)::int AS pending FROM outbox_events WHERE processed_at IS NULL`,
        ),
        this.db.oneOrNull<{ dlq: number }>(
          `SELECT COUNT(*)::int AS dlq FROM org_webhook_deliveries WHERE status IN ('FAILED', 'DLQ')`,
        ),
      ]);

      return {
        status: 'ready',
        database: 'connected',
        db_time: ping?.now,
        migrations_applied: Number(mig?.count || 0),
        latest_migration: mig?.filename || null,
        outbox_pending_events: Number(outbox?.pending || 0),
        webhook_failed_or_dlq: Number(dlq?.dlq || 0),
        demo_adapters_enabled: process.env.ENABLE_DEMO_ADAPTERS !== 'false',
      };
    } catch (err: any) {
      throw new ServiceUnavailableException({
        code: 'READINESS_CHECK_FAILED',
        message: 'Database readiness check failed.',
        detail: err?.message,
      });
    }
  }
}
