CREATE TABLE "promo_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" varchar(40) NOT NULL,
	"discount_percent" integer,
	"discount_hellers" integer,
	"valid_from" date,
	"valid_until" date,
	"max_uses" integer,
	"used_count" integer DEFAULT 0 NOT NULL,
	"service_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "promo_codes" ADD CONSTRAINT "promo_codes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "promo_codes_tenant_code_uniq" ON "promo_codes" USING btree ("tenant_id","code");--> statement-breakpoint
CREATE INDEX "promo_codes_tenant_idx" ON "promo_codes" USING btree ("tenant_id");--> statement-breakpoint
ALTER TABLE promo_codes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE promo_codes FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY promo_codes_tenant_isolation ON promo_codes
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
GRANT SELECT, INSERT, UPDATE, DELETE ON promo_codes TO app_user;
