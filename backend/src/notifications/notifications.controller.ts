import { Body, Controller, Delete, Get, HttpCode, Param, Post, Req, Res } from "@nestjs/common";
import { SkipThrottle, Throttle } from "@nestjs/throttler";
import type { Request, Response } from "express";
import type { AuthUser } from "../auth/auth-user";
import { CurrentUser } from "../auth/auth.decorators";
import { isStaffInCuneCoopScope } from "../common/crud/village-scope";
import { ParseRecordIdPipe } from "../common/pipes/validation.pipes";
import { RateLimitTier } from "../common/throttler/rate-limit.policy";
import { MarkNotificationsReadBatchDto } from "./notifications.dto";
import { NotificationsService } from "./notifications.service";

const SSE_HEARTBEAT_MS = 15_000;
// Đệm mở đầu 2KB chuẩn SSE comment giúp giải phóng tức thì bộ đệm proxy trung gian (Next.js rewrites / WebKit) ngay khi kết nối.
const SSE_CONNECT_PREAMBLE = `: connected ${" ".repeat(2048)}\n\n`;

function writeSseChunk(res: Response, chunk: string): void {
  if (res.writableEnded || res.destroyed) return;
  res.write(chunk);
  (res as Response & { flush?: () => void }).flush?.();
}

/** Thông báo của chính người đang đăng nhập (mọi vai trò), bao gồm kênh đẩy thời gian thực SSE. */
@Controller("notifications")
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.notifications.list(user);
  }

  @Get("stream")
  @SkipThrottle({ burst: true })
  @Throttle(RateLimitTier.AUTH_SESSION)
  stream(@CurrentUser() user: AuthUser, @Req() req: Request, @Res() res: Response): void {
    req.socket?.setNoDelay(true);
    res.socket?.setNoDelay(true);
    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Content-Encoding", "identity");
    res.setHeader("Cache-Control", "no-cache, no-store, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();
    writeSseChunk(res, SSE_CONNECT_PREAMBLE);

    let closed = false;
    let unsubscribe = () => {};
    const heartbeat = setInterval(() => {
      writeSseChunk(res, "event: ping\ndata: 1\n\n");
    }, SSE_HEARTBEAT_MS);
    heartbeat.unref?.();

    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      unsubscribe();
      if (!res.writableEnded && !res.destroyed) {
        res.end();
      }
    };

    unsubscribe = this.notifications.subscribeUserStream(
      user.id,
      user.role,
      (event) => {
        writeSseChunk(res, `data: ${JSON.stringify(event)}\n\n`);
      },
      {
        sessionId: user.sessionId ?? null,
        onEvict: cleanup,
        inCuneScope: isStaffInCuneCoopScope(user),
      },
    );

    req.on("close", cleanup);
    res.on("close", cleanup);
  }

  @Post("read-all")
  @HttpCode(200)
  readAll(@CurrentUser() user: AuthUser) {
    return this.notifications.markAllRead(user.id);
  }

  @Post("read-batch")
  @HttpCode(200)
  @SkipThrottle({ burst: true, write: true })
  @Throttle(RateLimitTier.NOTIFICATION_ACK)
  readBatch(@Body() dto: MarkNotificationsReadBatchDto, @CurrentUser() user: AuthUser) {
    return this.notifications.markReadBatch(user.id, dto.ids);
  }

  @Post("clear-read")
  @HttpCode(200)
  clearRead(@CurrentUser() user: AuthUser) {
    return this.notifications.clearRead(user.id);
  }

  @Delete("read")
  clearReadDelete(@CurrentUser() user: AuthUser) {
    return this.notifications.clearRead(user.id);
  }

  @Post(":id/read")
  @HttpCode(200)
  @SkipThrottle({ burst: true, write: true })
  @Throttle(RateLimitTier.NOTIFICATION_ACK)
  read(@Param("id", ParseRecordIdPipe) id: number, @CurrentUser() user: AuthUser) {
    return this.notifications.markRead(user.id, id);
  }
}
