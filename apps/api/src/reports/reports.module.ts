import { auditContext } from '../audit-context';
import {
  Module,
  Controller,
  Get,
  Post,
  Param,
  Query,
  Body,
  Req,
  Res,
  HttpCode,
} from '@nestjs/common';
import { CurrentUser as SignedInUser } from '@nestjs/authentication';
import { ExamAccessModule, ExamAccessPolicy } from '../exams/exam-access.module';
import { Can } from '@nestjs/authorization';
import type { FastifyRequest, FastifyReply } from 'fastify';
import type { CurrentUser } from '@metaexam/contracts';
import { ReportsService } from './reports.service';
@Controller('/api/v1/reports/exams')
@Can(ExamAccessPolicy, 'manage')
class ReportsController {
  constructor(private readonly service: ReportsService) {}
  @Get(':id') summary(
    @SignedInUser() u: CurrentUser,
    @Param('id') id: string,
    @Query() q: unknown,
  ) {
    return this.service.summary(u.id, id, q);
  }
  @Get(':id/records') list(
    @SignedInUser() u: CurrentUser,
    @Param('id') id: string,
    @Query() q: unknown,
  ) {
    return this.service.list(u.id, id, q);
  }
  @Post(':id/export') @HttpCode(200) async export(
    @SignedInUser() u: CurrentUser,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() r: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    const result = await this.service.export(u.id, id, body, auditContext(r));
    return reply
      .type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('Cache-Control', 'no-store')
      .header('Content-Disposition', `attachment; filename="${result.filename}"`)
      .send(result.bytes);
  }
}
@Module({
  imports: [ExamAccessModule],
  controllers: [ReportsController],
  providers: [ReportsService],
})
export class ReportsModule {}
