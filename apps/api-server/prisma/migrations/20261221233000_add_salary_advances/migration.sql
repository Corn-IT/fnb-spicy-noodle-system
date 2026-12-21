-- CreateTable
CREATE TABLE "salary_advances" (
    "id" SERIAL NOT NULL,
    "employee_id" INTEGER NOT NULL,
    "advance_date" DATE NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "payment_method" VARCHAR(16) NOT NULL DEFAULT 'TRANSFER',
    "note" TEXT,
    "created_by" INTEGER NOT NULL,
    "is_deleted" BOOLEAN NOT NULL DEFAULT false,
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "salary_advances_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_salary_advances_amount" CHECK ("amount" > 0),
    CONSTRAINT "chk_salary_advances_payment_method" CHECK ("payment_method" IN ('TRANSFER', 'CASH'))
);

-- CreateIndex
CREATE INDEX "idx_salary_advances_emp_date" ON "salary_advances"("employee_id", "advance_date", "is_deleted");

-- CreateIndex
CREATE INDEX "idx_salary_advances_date_active" ON "salary_advances"("advance_date", "is_deleted");

-- AddForeignKey
ALTER TABLE "salary_advances" ADD CONSTRAINT "salary_advances_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "salary_advances" ADD CONSTRAINT "salary_advances_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
