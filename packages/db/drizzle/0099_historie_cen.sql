CREATE TABLE "service_price_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	"price_hellers" integer NOT NULL,
	"variants" jsonb,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "service_price_history" ADD CONSTRAINT "service_price_history_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_price_history" ADD CONSTRAINT "service_price_history_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "service_price_history_service_idx" ON "service_price_history" USING btree ("service_id","changed_at");--> statement-breakpoint
ALTER TABLE service_price_history ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE service_price_history FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY service_price_history_tenant_isolation ON service_price_history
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
GRANT SELECT, INSERT ON service_price_history TO app_user;
--> statement-breakpoint
-- Trigger běží v kontextu volajícího (RLS kontext salonu je nastaven), INSERT
-- prochází politikou přes tenant_id = NEW.tenant_id.
CREATE OR REPLACE FUNCTION app.log_service_price() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT'
     OR NEW.price_hellers IS DISTINCT FROM OLD.price_hellers
     OR (NEW.metadata -> 'variants') IS DISTINCT FROM (OLD.metadata -> 'variants') THEN
    INSERT INTO service_price_history (tenant_id, service_id, price_hellers, variants)
    VALUES (NEW.tenant_id, NEW.id, NEW.price_hellers, NEW.metadata -> 'variants');
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER services_price_history
  AFTER INSERT OR UPDATE OF price_hellers, metadata ON services
  FOR EACH ROW EXECUTE FUNCTION app.log_service_price();
--> statement-breakpoint
-- Výchozí stav: současná cena platí od založení služby.
INSERT INTO service_price_history (tenant_id, service_id, price_hellers, variants, changed_at)
SELECT tenant_id, id, price_hellers, metadata -> 'variants', created_at FROM services;
