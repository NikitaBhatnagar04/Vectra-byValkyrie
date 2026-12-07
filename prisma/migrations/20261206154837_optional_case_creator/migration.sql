-- DropForeignKey
ALTER TABLE "RecoveryCase" DROP CONSTRAINT "RecoveryCase_createdByUserId_fkey";

-- AlterTable
ALTER TABLE "RecoveryCase" ALTER COLUMN "createdByUserId" DROP NOT NULL;

-- AddForeignKey
ALTER TABLE "RecoveryCase" ADD CONSTRAINT "RecoveryCase_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
