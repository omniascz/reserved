CREATE TABLE "pos_stock_movements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"kind" varchar(20) NOT NULL,
	"quantity" integer NOT NULL,
	"stock_after" integer NOT NULL,
	"booking_id" uuid,
	"supplier_id" uuid,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pos_suppliers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" varchar(200) NOT NULL,
	"email" varchar(255),
	"phone" varchar(32),
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "service_product_usage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"quantity" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "pos_products" ADD COLUMN "min_stock" integer;--> statement-breakpoint
ALTER TABLE "pos_products" ADD COLUMN "cost_hellers" integer;--> statement-breakpoint
ALTER TABLE "pos_products" ADD COLUMN "supplier_id" uuid;--> statement-breakpoint
ALTER TABLE "pos_stock_movements" ADD CONSTRAINT "pos_stock_movements_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_stock_movements" ADD CONSTRAINT "pos_stock_movements_product_id_pos_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."pos_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_suppliers" ADD CONSTRAINT "pos_suppliers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_product_usage" ADD CONSTRAINT "service_product_usage_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_product_usage" ADD CONSTRAINT "service_product_usage_product_id_pos_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."pos_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pos_stock_movements_product_idx" ON "pos_stock_movements" USING btree ("product_id","created_at");--> statement-breakpoint
CREATE INDEX "pos_stock_movements_tenant_idx" ON "pos_stock_movements" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "pos_suppliers_tenant_idx" ON "pos_suppliers" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "service_product_usage_uniq" ON "service_product_usage" USING btree ("service_id","product_id");--> statement-breakpoint
ALTER TABLE "pos_products" ADD CONSTRAINT "pos_products_supplier_id_pos_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."pos_suppliers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_product_usage" ADD CONSTRAINT "service_product_usage_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE pos_suppliers ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE pos_suppliers FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY pos_suppliers_tenant_isolation ON pos_suppliers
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
GRANT SELECT, INSERT, UPDATE, DELETE ON pos_suppliers TO app_user;
--> statement-breakpoint
ALTER TABLE pos_stock_movements ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE pos_stock_movements FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY pos_stock_movements_tenant_isolation ON pos_stock_movements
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
GRANT SELECT, INSERT ON pos_stock_movements TO app_user;
--> statement-breakpoint
ALTER TABLE service_product_usage ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE service_product_usage FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY service_product_usage_tenant_isolation ON service_product_usage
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
GRANT SELECT, INSERT, UPDATE, DELETE ON service_product_usage TO app_user;
