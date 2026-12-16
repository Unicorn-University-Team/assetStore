-- AlterTable
ALTER TABLE "user_account" ADD COLUMN     "google_sub" VARCHAR(255),
ALTER COLUMN "password_hash" DROP NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "user_account_google_sub_key" ON "user_account"("google_sub");
