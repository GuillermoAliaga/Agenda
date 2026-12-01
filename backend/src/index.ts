import express, { Request, Response } from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { pool } from './db';
import { authMiddleware, AuthRequest } from './auth';

const app = express();
const PORT = process.env.PORT || 3001;
const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret_change_me';

app.use(cors());
app.use(express.json());

// Ruta rápida para comprobar en el navegador si el backend responde
app.get('/health', (_req: Request, res: Response) => {
  res.json({ ok: true });
});

// ==================== AUTENTICACIÓN ====================

app.post('/auth/register', async (req: Request, res: Response) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: 'Usuario y contraseña requeridos' });
    }

    const hash = await bcrypt.hash(password, 10);
    const result = await pool.query(
      'INSERT INTO users (username, password_hash) VALUES ($1, $2) RETURNING id, username',
      [username.trim().toLowerCase(), hash]
    );

    const user = result.rows[0];
    const token = jwt.sign({ userId: user.id }, JWT_SECRET, { expiresIn: '30d' });
    res.status(201).json({ token, username: user.username });
  } catch (err: any) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'Ese nombre de usuario ya existe' });
    }
    res.status(500).json({ error: 'Error al registrar usuario' });
  }
});

app.post('/auth/login', async (req: Request, res: Response) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: 'Usuario y contraseña requeridos' });
    }

    const result = await pool.query('SELECT * FROM users WHERE username = $1', [
      username.trim().toLowerCase(),
    ]);

    const user = result.rows[0];
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({ error: 'Usuario o contraseña incorrectos' });
    }

    const token = jwt.sign({ userId: user.id }, JWT_SECRET, { expiresIn: '30d' });
    res.json({ token, username: user.username });
  } catch {
    res.status(500).json({ error: 'Error al iniciar sesión' });
  }
});

// ==================== TAREAS (PROTEGIDAS) ====================

app.get('/tasks', authMiddleware, async (req: AuthRequest, res: Response) => {
  try {
    const { month } = req.query;
    const result = month
      ? await pool.query(
          `SELECT id, title, TO_CHAR(due_date::date, 'YYYY-MM-DD') AS due_date, completed
           FROM tasks
           WHERE user_id = $1 AND TO_CHAR(due_date::date, 'YYYY-MM') = $2
           ORDER BY due_date, id`,
          [req.userId, month]
        )
      : await pool.query(
          `SELECT id, title, TO_CHAR(due_date::date, 'YYYY-MM-DD') AS due_date, completed
           FROM tasks
           WHERE user_id = $1
           ORDER BY due_date, id`,
          [req.userId]
        );

    res.json(result.rows);
  } catch (err) {
    console.error('GET /tasks error:', err);
    res.status(500).json({ error: 'Error al obtener tareas' });
  }
});

app.post('/tasks', authMiddleware, async (req: AuthRequest, res: Response) => {
  try {
    const title = String(req.body?.title ?? '').trim();
    const dueDate = String(req.body?.due_date ?? '').trim();

    if (!title || !dueDate) {
      return res.status(400).json({ error: 'Título y fecha requeridos' });
    }

    const result = await pool.query(
      `INSERT INTO tasks (title, due_date, user_id)
       VALUES ($1, $2::date, $3)
       RETURNING id, title, TO_CHAR(due_date::date, 'YYYY-MM-DD') AS due_date, completed`,
      [title, dueDate, req.userId]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('POST /tasks error:', err);
    res.status(500).json({ error: 'Error al crear tarea' });
  }
});

app.patch('/tasks/:id/toggle', authMiddleware, async (req: AuthRequest, res: Response) => {
  try {
    const result = await pool.query(
      `UPDATE tasks
       SET completed = NOT completed
       WHERE id = $1 AND user_id = $2
       RETURNING id, title, TO_CHAR(due_date::date, 'YYYY-MM-DD') AS due_date, completed`,
      [req.params.id, req.userId]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Tarea no encontrada' });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error('PATCH /tasks/:id/toggle error:', err);
    res.status(500).json({ error: 'Error al actualizar tarea' });
  }
});

app.delete('/tasks/:id', authMiddleware, async (req: AuthRequest, res: Response) => {
  try {
    await pool.query('DELETE FROM tasks WHERE id = $1 AND user_id = $2', [
      req.params.id,
      req.userId,
    ]);
    res.status(204).send();
  } catch (err) {
    console.error('DELETE /tasks/:id error:', err);
    res.status(500).json({ error: 'Error al borrar tarea' });
  }
});

// ==================== HÁBITOS (PROTEGIDOS) ====================

app.get('/habits/month', authMiddleware, async (req: AuthRequest, res: Response) => {
  try {
    const month = req.query.month as string;
    const habitsRes = await pool.query(
      'SELECT id, name, unit, goal FROM habits WHERE user_id = $1 ORDER BY id ASC',
      [req.userId]
    );
    const logsRes = await pool.query(
      `SELECT hl.habit_id, TO_CHAR(hl.log_date::date, 'YYYY-MM-DD') AS date, hl.value
       FROM habit_logs hl
       JOIN habits h ON h.id = hl.habit_id
       WHERE h.user_id = $1 AND TO_CHAR(hl.log_date::date, 'YYYY-MM') = $2`,
      [req.userId, month]
    );

    const logsByHabit: Record<number, Record<string, number>> = {};
    for (const row of logsRes.rows) {
      if (!logsByHabit[row.habit_id]) logsByHabit[row.habit_id] = {};
      logsByHabit[row.habit_id][row.date] = row.value;
    }

    const result = habitsRes.rows.map((h) => ({
      ...h,
      logs: logsByHabit[h.id] || {},
    }));

    res.json(result);
  } catch (err) {
    console.error('GET /habits/month error:', err);
    res.status(500).json({ error: 'Error al obtener hábitos del mes' });
  }
});

app.post('/habits', authMiddleware, async (req: AuthRequest, res: Response) => {
  try {
    const { name, unit = '', goal = 1 } = req.body;
    const result = await pool.query(
      'INSERT INTO habits (name, unit, goal, user_id) VALUES ($1, $2, $3, $4) RETURNING *',
      [name, unit, Math.max(1, Number(goal) || 1), req.userId]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('POST /habits error:', err);
    res.status(500).json({ error: 'Error al crear hábito' });
  }
});

app.post('/habits/:id/log', authMiddleware, async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const { date, value } = req.body;

    const owner = await pool.query('SELECT id FROM habits WHERE id = $1 AND user_id = $2', [
      id,
      req.userId,
    ]);
    if (owner.rows.length === 0) return res.status(404).json({ error: 'Hábito no encontrado' });

    if (value <= 0) {
      await pool.query('DELETE FROM habit_logs WHERE habit_id = $1 AND log_date = $2::date', [
        id,
        date,
      ]);
      return res.json({ habit_id: Number(id), date, value: 0 });
    }

    const existing = await pool.query(
      'SELECT id FROM habit_logs WHERE habit_id = $1 AND log_date = $2::date',
      [id, date]
    );

    if (existing.rows.length > 0) {
      await pool.query('UPDATE habit_logs SET value = $1 WHERE id = $2', [
        value,
        existing.rows[0].id,
      ]);
    } else {
      await pool.query(
        'INSERT INTO habit_logs (habit_id, log_date, value) VALUES ($1, $2::date, $3)',
        [id, date, value]
      );
    }

    res.json({ habit_id: Number(id), date, value });
  } catch (err) {
    console.error('POST /habits/:id/log error:', err);
    res.status(500).json({ error: 'Error al registrar hábito' });
  }
});

app.delete('/habits/:id', authMiddleware, async (req: AuthRequest, res: Response) => {
  try {
    await pool.query('DELETE FROM habits WHERE id = $1 AND user_id = $2', [
      req.params.id,
      req.userId,
    ]);
    res.status(204).send();
  } catch (err) {
    console.error('DELETE /habits/:id error:', err);
    res.status(500).json({ error: 'Error al borrar hábito' });
  }
});

// ==================== NOTAS Y NOTA RÁPIDA (PROTEGIDAS) ====================

app.get('/notes', authMiddleware, async (req: AuthRequest, res: Response) => {
  try {
    const result = await pool.query(
      `SELECT id, title, content, pinned, is_quick, updated_at
       FROM notes
       WHERE user_id = $1
       ORDER BY pinned DESC, updated_at DESC, id DESC`,
      [req.userId]
    );

    const quickRow = result.rows.find((r) => r.is_quick);
    const regularNotes = result.rows.filter((r) => !r.is_quick);

    res.json({
      quickNote: quickRow ? quickRow.content : '',
      notes: regularNotes,
    });
  } catch (err) {
    console.error('GET /notes error:', err);
    res.status(500).json({ error: 'Error al obtener notas' });
  }
});

app.put('/notes/quick', authMiddleware, async (req: AuthRequest, res: Response) => {
  try {
    const content = String(req.body?.content ?? '');
    const existing = await pool.query(
      'SELECT id FROM notes WHERE user_id = $1 AND is_quick = TRUE LIMIT 1',
      [req.userId]
    );

    if (existing.rows.length > 0) {
      await pool.query(
        'UPDATE notes SET content = $1, updated_at = NOW() WHERE id = $2 AND user_id = $3',
        [content, existing.rows[0].id, req.userId]
      );
    } else {
      await pool.query(
        'INSERT INTO notes (user_id, title, content, is_quick) VALUES ($1, $2, $3, TRUE)',
        [req.userId, 'Nota rápida', content]
      );
    }

    res.json({ ok: true });
  } catch (err) {
    console.error('PUT /notes/quick error:', err);
    res.status(500).json({ error: 'Error al guardar nota rápida' });
  }
});

app.post('/notes', authMiddleware, async (req: AuthRequest, res: Response) => {
  try {
    const title = String(req.body?.title ?? '');
    const content = String(req.body?.content ?? '');
    const pinned = Boolean(req.body?.pinned);

    const result = await pool.query(
      `INSERT INTO notes (user_id, title, content, pinned, is_quick)
       VALUES ($1, $2, $3, $4, FALSE)
       RETURNING id, title, content, pinned, is_quick, updated_at`,
      [req.userId, title, content, pinned]
    );

    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('POST /notes error:', err);
    res.status(500).json({ error: 'Error al crear nota' });
  }
});

app.patch('/notes/:id', authMiddleware, async (req: AuthRequest, res: Response) => {
  try {
    const noteId = Number(req.params.id);
    if (!Number.isInteger(noteId) || noteId <= 0) {
      return res.status(400).json({ error: 'ID de nota no válido' });
    }

    const current = await pool.query(
      'SELECT title, content, pinned FROM notes WHERE id = $1 AND user_id = $2 AND is_quick = FALSE',
      [noteId, req.userId]
    );
    if (current.rows.length === 0) {
      return res.status(404).json({ error: 'Nota no encontrada' });
    }

    const prev = current.rows[0];
    const title = req.body?.title !== undefined ? String(req.body.title) : prev.title;
    const content = req.body?.content !== undefined ? String(req.body.content) : prev.content;
    const pinned = req.body?.pinned !== undefined ? Boolean(req.body.pinned) : prev.pinned;

    const result = await pool.query(
      `UPDATE notes
       SET title = $1, content = $2, pinned = $3, updated_at = NOW()
       WHERE id = $4 AND user_id = $5
       RETURNING id, title, content, pinned, is_quick, updated_at`,
      [title, content, pinned, noteId, req.userId]
    );

    res.json(result.rows[0]);
  } catch (err) {
    console.error('PATCH /notes/:id error:', err);
    res.status(500).json({ error: 'Error al actualizar nota' });
  }
});

app.delete('/notes/:id', authMiddleware, async (req: AuthRequest, res: Response) => {
  try {
    const noteId = Number(req.params.id);
    if (!Number.isInteger(noteId) || noteId <= 0) {
      return res.status(400).json({ error: 'ID de nota no válido' });
    }

    await pool.query(
      'DELETE FROM notes WHERE id = $1 AND user_id = $2 AND is_quick = FALSE',
      [noteId, req.userId]
    );
    res.status(204).send();
  } catch (err) {
    console.error('DELETE /notes/:id error:', err);
    res.status(500).json({ error: 'Error al eliminar nota' });
  }
});

app.listen(PORT, () => {
  console.log(`Servidor corriendo en http://localhost:${PORT}`);
});