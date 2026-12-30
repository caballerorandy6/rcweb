-- CreateEnum
CREATE TYPE "CampaignPauseReason" AS ENUM ('manual', 'bounces');

-- CreateEnum
CREATE TYPE "CampaignNotice" AS ENUM ('paused_bounces', 'completed');

-- AlterTable
ALTER TABLE "EmailCampaign" ADD COLUMN     "autoSend" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "bouncesAcceptedFor" TIMESTAMP(3),
ADD COLUMN     "pauseReason" "CampaignPauseReason",
ADD COLUMN     "pausedAt" TIMESTAMP(3),
ADD COLUMN     "pendingNotice" "CampaignNotice",
ADD COLUMN     "skipReason" TEXT,
ADD COLUMN     "skippedAt" TIMESTAMP(3);
