import { Module } from "@nestjs/common";
import { PartnerInquiriesController } from "./partner-inquiries.controller";
import { PartnerInquiriesService } from "./partner-inquiries.service";
import { NewsController } from "./news.controller";
import { NewsService } from "./news.service";

@Module({
  controllers: [NewsController, PartnerInquiriesController],
  providers: [NewsService, PartnerInquiriesService],
})
export class NewsModule {}
