CREATE TABLE "pos_cash_closures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"business_date" date NOT NULL,
	"opening_float_hellers" integer DEFAULT 0 NOT NULL,
	"expected_cash_hellers" integer NOT NULL,
	"counted_cash_hellers" integer NOT NULL,
	"difference_hellers" integer NOT NULL,
	"totals" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"note" text,
	"closed_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "pos_sales" ADD COLUMN "booking_id" uuid;--> statement-breakpoint
ALTER TABLE "pos_sales" ADD COLUMN "discount_hellers" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "pos_sales" ADD COLUMN "tip_hellers" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "pos_sales" ADD COLUMN "tip_employee_id" uuid;--> statement-breakpoint
ALTER TABLE "pos_cash_closures" ADD CONSTRAINT "pos_cash_closures_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_cash_closures" ADD CONSTRAINT "pos_cash_closures_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pos_cash_closures_tenant_date_uniq" ON "pos_cash_closures" USING btree ("tenant_id","business_date");--> statement-breakpoint
CREATE UNIQUE INDEX "pos_sales_booking_uniq" ON "pos_sales" USING btree ("booking_id") WHERE booking_id IS NOT NULL;--> statement-breakpoint
ALTER TABLE pos_cash_closures ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE pos_cash_closures FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY pos_cash_closures_tenant_isolation ON pos_cash_closures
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
GRANT SELECT, INSERT, UPDATE, DELETE ON pos_cash_closures TO app_user;
