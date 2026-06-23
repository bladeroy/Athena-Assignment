import 'dotenv/config';
import cors from 'cors';
import express from 'express';
import { router } from './routes.js';
import { errorHandler, notFound } from './errors.js';

const app = express();
const port = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: '1mb' }));

app.get('/', (req, res) => {
  res.json({
    message: 'Case Management Backend API',
    health: '/api/health',
    login: {
      method: 'POST',
      path: '/api/login',
      body: {
        email: 'admin@example.com',
        password: 'password123',
      },
    },
  });
});

app.use('/api', router);
app.use(notFound);
app.use(errorHandler);

app.listen(port, () => {
  console.log(`API server listening on http://localhost:${port}`);
});
