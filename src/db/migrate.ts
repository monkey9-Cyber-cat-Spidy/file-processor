import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { db, pgClient } from './client';

async function runMigrate() {
  console.log('Running Drizzle migrations...');
  try {
    await migrate(db, { migrationsFolder: './src/db/migrations' });
    console.log('Database migrations successfully completed.');
  } catch (error) {
    console.error('Database migrations failed:', error);
    process.exit(1);
  } finally {
    await pgClient.end();
  }
}

runMigrate();
