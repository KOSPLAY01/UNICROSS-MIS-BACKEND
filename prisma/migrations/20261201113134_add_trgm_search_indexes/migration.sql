-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- CreateIndex
CREATE INDEX "IdCard_cardNumber_trgm_idx" ON "IdCard" USING GIN ("cardNumber" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Staff_firstName_trgm_idx" ON "Staff" USING GIN ("firstName" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Staff_otherNames_trgm_idx" ON "Staff" USING GIN ("otherNames" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Staff_surname_trgm_idx" ON "Staff" USING GIN ("surname" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Staff_computerNumber_trgm_idx" ON "Staff" USING GIN ("computerNumber" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Staff_phone_trgm_idx" ON "Staff" USING GIN ("phone" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Staff_email_trgm_idx" ON "Staff" USING GIN ("email" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Student_firstName_trgm_idx" ON "Student" USING GIN ("firstName" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Student_middleName_trgm_idx" ON "Student" USING GIN ("middleName" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Student_lastName_trgm_idx" ON "Student" USING GIN ("lastName" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Student_matricNumber_trgm_idx" ON "Student" USING GIN ("matricNumber" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Student_phone_trgm_idx" ON "Student" USING GIN ("phone" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Student_email_trgm_idx" ON "Student" USING GIN ("email" gin_trgm_ops);
