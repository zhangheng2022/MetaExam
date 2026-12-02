import { Injectable, Module } from '@nestjs/common';
import { audit, IdentityError, type AuditContext } from '@metaexam/db';
import { Runtime } from '../database/database.module';
@Injectable()
export class AuditService {
  constructor(private readonly runtime: Runtime) {}
  write(event: string, outcome: string, context: AuditContext, actorId: string | null = null) {
    return audit(this.runtime.db.pool, event, outcome, context, actorId);
  }
  async onFailure<T>(
    event: string,
    actor: string,
    context: AuditContext,
    action: () => Promise<T>,
  ): Promise<T> {
    try {
      return await action();
    } catch (error) {
      if (error instanceof IdentityError) await this.write(event, 'failure', context, actor);
      throw error;
    }
  }
}
@Module({ providers: [AuditService], exports: [AuditService] })
export class AuditModule {}
