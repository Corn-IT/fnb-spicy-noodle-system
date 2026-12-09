import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import * as path from 'path';
import * as dotenv from 'dotenv';
import { applyProductionPoolDefaults, requirePostgresTls } from './postgres-tls';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), 'apps/api-server/.env') });

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    const databaseUrl = process.env.FNB_DATABASE_URL ?? process.env.DATABASE_URL;
    const datasourceUrl =
      process.env.NODE_ENV === 'production'
        ? applyProductionPoolDefaults(requirePostgresTls(databaseUrl))
        : databaseUrl;
    super({ datasourceUrl });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
    if (process.env.NODE_ENV === 'production') {
      try {
        const [role] = await this.$queryRaw<{ safe: boolean }[]>`
          SELECT (
            current_user = 'fnb_runtime'
            AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)
            AND NOT has_schema_privilege(current_user, 'public', 'CREATE')
            AND NOT has_database_privilege(current_user, current_database(), 'CREATE')
            AND NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member = pg_roles.oid)
            AND NOT EXISTS (SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relowner = pg_roles.oid)
          ) AS safe
          FROM pg_roles WHERE rolname = current_user
        `;
        if (!role?.safe) {
          const message = 'Production API requires the restricted fnb_runtime PostgreSQL role';
          Logger.error(message, PrismaService.name);
          throw new Error(message);
        }
      } catch (error) {
        await this.$disconnect();
        throw error;
      }
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
