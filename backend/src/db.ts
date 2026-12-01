import { Pool, types } from 'pg';
import dotenv from 'dotenv';

dotenv.config();

// Evita que pg convierta DATE a objeto Date (previene desfases de -1 día por zona horaria)
types.setTypeParser(1082, (val: string) => val);

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});