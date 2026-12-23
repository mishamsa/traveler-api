import pg from 'pg';

// numeric повертаємо числом, date рядком YYYY-MM-DD без зсуву часового поясу
pg.types.setTypeParser(pg.types.builtins.NUMERIC, Number);
pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value);

export function createPool(connectionString = process.env.DATABASE_URL) {
  const pool = new pg.Pool({
    connectionString,
    max: Number(process.env.DB_POOL ?? 10),
  });
  // Обрив вільного з'єднання не має зупиняти процес, пул відкриє нове
  pool.on('error', (error) => console.error('Idle connection error:', error.message));
  return pool;
}

export async function transaction(pool, work) {
  const client = await pool.connect();
  let failure;
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    failure = error;
    await client.query('ROLLBACK').catch((rollbackError) => { failure = rollbackError; });
    throw error;
  } finally {
    // З'єднання, на якому не вдався ROLLBACK, у пул не повертаємо
    client.release(failure && failure.code === undefined ? failure : undefined);
  }
}
