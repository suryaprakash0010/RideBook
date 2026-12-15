import express from 'express';
import { z } from 'zod';
import {
  hashPassword,
  verifyPassword,
  signToken,
  UnauthorizedError,
  ConflictError,
} from '@ridebook/shared';

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  fullName: z.string().min(2).max(120),
  role: z.enum(['RIDER', 'DRIVER', 'ADMIN']).default('RIDER'),
  phone: z.string().optional(),
  vehicleType: z.enum(['BIKE', 'AUTO', 'SEDAN', 'VAN']).optional(),
  vehiclePlate: z.string().optional(),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export function createAuthRouter({ pgPool }) {
  const router = express.Router();

  router.post('/register', async (req, res, next) => {
    try {
      const data = registerSchema.parse(req.body);
      const passwordHash = hashPassword(data.password);

      const existing = await pgPool.query('SELECT id FROM users WHERE email = $1', [data.email]);
      if (existing.rows.length > 0) {
        throw new ConflictError('Email is already registered');
      }

      const { rows } = await pgPool.query(
        `INSERT INTO users (email, password_hash, full_name, role, phone)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, email, full_name, role, phone, created_at`,
        [data.email, passwordHash, data.fullName, data.role, data.phone || null]
      );
      const user = rows[0];

      if (data.role === 'DRIVER') {
        const plate = data.vehiclePlate || `OD-${Math.floor(1000 + Math.random() * 9000)}`;
        await pgPool.query(
          `INSERT INTO drivers (id, vehicle_type, vehicle_plate, is_online)
           VALUES ($1, $2, $3, TRUE)
           ON CONFLICT (id) DO NOTHING`,
          [user.id, data.vehicleType || 'SEDAN', plate]
        );
      }

      const token = signToken({ sub: user.id, email: user.email, role: user.role });
      res.status(201).json({
        token,
        user: {
          id: user.id,
          email: user.email,
          fullName: user.full_name,
          role: user.role,
          phone: user.phone,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/login', async (req, res, next) => {
    try {
      const data = loginSchema.parse(req.body);
      const { rows } = await pgPool.query(
        'SELECT id, email, password_hash, full_name, role, phone FROM users WHERE email = $1',
        [data.email]
      );
      const user = rows[0];
      if (!user || !verifyPassword(data.password, user.password_hash)) {
        throw new UnauthorizedError('Invalid email or password');
      }

      const token = signToken({ sub: user.id, email: user.email, role: user.role });
      res.json({
        token,
        user: {
          id: user.id,
          email: user.email,
          fullName: user.full_name,
          role: user.role,
          phone: user.phone,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/me', async (req, res, next) => {
    try {
      if (!req.user?.id) {
        return res.status(401).json({ error: 'UNAUTHORIZED', message: 'Not authenticated' });
      }
      const { rows } = await pgPool.query(
        'SELECT id, email, full_name, role, phone FROM users WHERE id = $1',
        [req.user.id]
      );
      const user = rows[0];
      if (!user) {
        return res.status(401).json({ error: 'UNAUTHORIZED', message: 'User account no longer exists' });
      }
      if (user.role === 'DRIVER') {
        const plate = `OD-${Math.floor(1000 + Math.random() * 9000)}`;
        await pgPool.query(
          `INSERT INTO drivers (id, vehicle_type, vehicle_plate, is_online)
           VALUES ($1, 'SEDAN', $2, TRUE)
           ON CONFLICT (id) DO NOTHING`,
          [user.id, plate]
        );
      }
      return res.json({
        user: {
          id: user.id,
          email: user.email,
          fullName: user.full_name,
          role: user.role,
          phone: user.phone,
        },
      });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
