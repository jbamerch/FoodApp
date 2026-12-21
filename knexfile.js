require('dotenv').config();

const connection = {
  host: process.env.DB_HOST || '127.0.0.1',
  user: process.env.DB_USER || process.env.MYSQL_USER,
  password: process.env.DB_PASSWORD || process.env.MYSQL_PASSWORD,
  database: process.env.DB_NAME || process.env.MYSQL_DATABASE,
  port: Number(process.env.MYSQL_PORT || 3306),
  allowPublicKeyRetrieval: true,
  charset: 'utf8mb4',
};

const base = {
  client: 'mysql2',
  connection,
  migrations: {
    directory: './migrations',
  },
  seeds: {
    directory: './seeds',
  },
};

module.exports = {
  development: base,
  production: base,
};
