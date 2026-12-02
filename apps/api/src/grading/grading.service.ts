import { Injectable } from '@nestjs/common';
import { GradingRepository, type AuditContext } from '@metaexam/db';
import {
  idSchema,
  positionSchema,
  gradeSchema,
  releaseGradesSchema,
  gradingQuerySchema,
} from '@metaexam/contracts';
import { Runtime } from '../database/database.module';
import { parseRequest } from '../parse-request';
@Injectable()
export class GradingService {
  private readonly repository: GradingRepository;
  constructor(runtime: Runtime) {
    this.repository = new GradingRepository(runtime.db);
  }
  overview(actor: string, id: string) {
    return this.repository.overview(actor, parseRequest(idSchema, id));
  }
  candidates(actor: string, id: string, q: unknown) {
    return this.repository.candidates(
      actor,
      parseRequest(idSchema, id),
      parseRequest(gradingQuerySchema, q),
    );
  }
  nextPending(actor: string, id: string, attempt: string, q: unknown) {
    return this.repository.nextPending(
      actor,
      parseRequest(idSchema, id),
      parseRequest(idSchema, attempt),
      parseRequest(gradingQuerySchema, q),
    );
  }
  detail(actor: string, id: string, attempt: string, position: string) {
    return this.repository.detail(
      actor,
      parseRequest(idSchema, id),
      parseRequest(idSchema, attempt),
      parseRequest(positionSchema, position),
    );
  }
  save(
    actor: string,
    id: string,
    attempt: string,
    position: string,
    body: unknown,
    ctx: AuditContext,
  ) {
    return this.repository.save(
      actor,
      parseRequest(idSchema, id),
      parseRequest(idSchema, attempt),
      parseRequest(positionSchema, position),
      parseRequest(gradeSchema, body),
      ctx,
    );
  }
  publish(actor: string, id: string, body: unknown, ctx: AuditContext) {
    return this.repository.publish(
      actor,
      parseRequest(idSchema, id),
      parseRequest(releaseGradesSchema, body).revision,
      ctx,
    );
  }
  result(actor: string, id: string) {
    return this.repository.result(actor, parseRequest(idSchema, id));
  }
  image(actor: string, id: string, attempt: string, file: string) {
    return this.repository.image(
      actor,
      parseRequest(idSchema, id),
      parseRequest(idSchema, attempt),
      parseRequest(idSchema, file),
    );
  }
}
