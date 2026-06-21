const path = require('path');
const express = require('express');
const cors = require('cors');
const callsRouter = require('./routes/calls');
const chatRouter = require('./routes/chat');

const ROOT_DIR = path.resolve(__dirname, '..', '..');

require('dotenv').config({ path: path.join(ROOT_DIR, '.env') });

const app = express();

app.use(cors({ origin: '*', methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] }));
app.use(express.json());

app.use('/calls', callsRouter);
app.use('/chat', chatRouter);

// Serve the root index.html for all non-API routes so the dashboard loads at /
app.get('/{*path}', (req, res) => {
  res.sendFile(path.join(ROOT_DIR, 'index.html'));
});

module.exports = app;
