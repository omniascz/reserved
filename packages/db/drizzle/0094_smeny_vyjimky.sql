CREATE TABLE "employee_schedule_overrides" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"date" date NOT NULL,
	"start_time" time,
	"end_time" time,
	"note" varchar(200),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "employee_working_hours" ADD COLUMN "week_parity" varchar(4) DEFAULT 'all' NOT NULL;--> statement-breakpoint
ALTER TABLE "employee_schedule_overrides" ADD CONSTRAINT "employee_schedule_overrides_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_schedule_overrides" ADD CONSTRAINT "employee_schedule_overrides_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "employee_schedule_overrides_emp_date_uniq" ON "employee_schedule_overrides" USING btree ("employee_id","date");--> statement-breakpoint
ALTER TABLE employee_schedule_overrides ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE employee_schedule_overrides FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY employee_schedule_overrides_tenant_isolation ON employee_schedule_overrides
  FOR ALL
  USING (
    app.current_role_or_null() = 'service'
    OR tenant_id = app.current_tenant_id_or_null()
  )
  WITH CHECK (
    app.current_role_or_null() = 'service'
    OR tenant_id = app.current_tenant_id_or_null()
  );
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON employee_schedule_overrides TO app_user;
