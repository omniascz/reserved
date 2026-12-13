CREATE TABLE "shared_location_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"location_id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shared_locations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(16) NOT NULL,
	"name" varchar(200) NOT NULL,
	"address" varchar(300),
	"host_tenant_id" uuid NOT NULL,
	"invite_code" varchar(16) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "shared_location_members" ADD CONSTRAINT "shared_location_members_location_id_shared_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."shared_locations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_location_members" ADD CONSTRAINT "shared_location_members_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_locations" ADD CONSTRAINT "shared_locations_host_tenant_id_tenants_id_fk" FOREIGN KEY ("host_tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "shared_location_members_tenant_uniq" ON "shared_location_members" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "shared_location_members_location_idx" ON "shared_location_members" USING btree ("location_id");--> statement-breakpoint
CREATE UNIQUE INDEX "shared_locations_code_uniq" ON "shared_locations" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "shared_locations_invite_uniq" ON "shared_locations" USING btree ("invite_code");--> statement-breakpoint
CREATE UNIQUE INDEX "shared_locations_host_uniq" ON "shared_locations" USING btree ("host_tenant_id");--> statement-breakpoint
ALTER TABLE shared_locations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE shared_locations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY shared_locations_tenant_isolation ON shared_locations
  FOR ALL
  USING (
    app.current_role_or_null() = 'service'
    OR host_tenant_id = app.current_tenant_id_or_null()
  )
  WITH CHECK (
    app.current_role_or_null() = 'service'
    OR host_tenant_id = app.current_tenant_id_or_null()
  );
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON shared_locations TO app_user;
--> statement-breakpoint
ALTER TABLE shared_location_members ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE shared_location_members FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY shared_location_members_tenant_isolation ON shared_location_members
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
GRANT SELECT, INSERT, UPDATE, DELETE ON shared_location_members TO app_user;
