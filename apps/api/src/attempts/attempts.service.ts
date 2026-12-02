import { Injectable } from '@nestjs/common';
import { AttemptRepository, IdentityError } from '@metaexam/db';
import type { AuditContext } from '@metaexam/db';
import {
  idSchema,
  positionSchema,
  saveAnswerSchema,
  saveReviewMarkSchema,
  submitAttemptSchema,
  startAttemptSchema,
} from '@metaexam/contracts';
import { Runtime } from '../database/database.module';
import { parseRequest } from '../parse-request';
@Injectable()
export class AttemptsService {
  private readonly repository: AttemptRepository;
  constructor(private readonly runtime: Runtime) {
    this.repository = new AttemptRepository(runtime.db);
  }
  async start(actor: string, exam: string, body: unknown, ctx: AuditContext) {
    parseRequest(startAttemptSchema, body ?? {});
    if (this.runtime.draining) throw new IdentityError('SERVICE_STOPPING', 503);
    this.runtime.admissions++;
    try {
      return await this.repository.start(actor, parseRequest(idSchema, exam), ctx);
    } finally {
      this.runtime.admissions--;
    }
  }
  detail(actor: string, id: string) {
    return this.repository.detail(actor, parseRequest(idSchema, id));
  }
  question(actor: string, id: string, position: string) {
    return this.repository.question(
      actor,
      parseRequest(idSchema, id),
      parseRequest(positionSchema, position),
    );
  }
  save(actor: string, id: string, position: string, body: unknown) {
    return this.repository.save(
      actor,
      parseRequest(idSchema, id),
      parseRequest(positionSchema, position),
      parseRequest(saveAnswerSchema, body),
    );
  }
  submit(actor: string, id: string, body: unknown, ctx: AuditContext) {
    return this.repository.submit(
      actor,
      parseRequest(idSchema, id),
      parseRequest(submitAttemptSchema, body).revision,
      ctx,
    );
  }
  reviewMark(actor: string, id: string, position: string, body: unknown, ctx: AuditContext) {
    return this.repository.reviewMark(
      actor,
      parseRequest(idSchema, id),
      parseRequest(positionSchema, position),
      parseRequest(saveReviewMarkSchema, body),
      ctx,
    );
  }
  image(actor: string, id: string, file: string) {
    return this.repository.image(actor, parseRequest(idSchema, id), parseRequest(idSchema, file));
  }
}
