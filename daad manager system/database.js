const { Pool } = require('pg');
const bcrypt = require('bcryptjs');

// الاتصال باستخدام متغير البيئة الذي توفره خدمات مثل Vercel Postgres أو Supabase
const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: {
        rejectUnauthorized: false // ضروري للاتصال بقواعد البيانات السحابية
    }
});

const initializeDatabase = async () => {
    console.log('Connecting to PostgreSQL...');
    const client = await pool.connect();
    console.log('Connected to PostgreSQL successfully.');

    try {
        // Create users table
        await client.query(`
            CREATE TABLE IF NOT EXISTS users (
                id SERIAL PRIMARY KEY,
                name TEXT,
                email TEXT UNIQUE NOT NULL,
                password TEXT,
                role TEXT,
                language TEXT DEFAULT 'en',
                pushSubscription TEXT
            )`);
        console.log("Users table checked/created.");

        // Create records table
        await client.query(`
            CREATE TABLE IF NOT EXISTS records (
                id SERIAL PRIMARY KEY,
                user_id INTEGER REFERENCES users(id),
                client_name TEXT,
                service TEXT,
                amount REAL,
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            )`);
        console.log("Records table checked/created.");

        // Create clients table
        await client.query(`
            CREATE TABLE IF NOT EXISTS clients (
                id SERIAL PRIMARY KEY,
                "userId" INTEGER REFERENCES users(id),
                name TEXT NOT NULL,
                phone TEXT,
                category TEXT,
                status TEXT,
                tags TEXT,
                "contactTimes" TEXT,
                meeting TEXT,
                notes TEXT,
                "engagementScore" REAL DEFAULT 0,
                interactions TEXT,
                "notificationsSent" TEXT
            )`);
        console.log("Clients table checked/created.");

        // Create tasks table
        await client.query(`
            CREATE TABLE IF NOT EXISTS tasks (
                id SERIAL PRIMARY KEY,
                "userId" INTEGER REFERENCES users(id),
                text TEXT NOT NULL,
                datetime TEXT NOT NULL,
                "clientId" INTEGER,
                "clientName" TEXT,
                completed BOOLEAN DEFAULT FALSE,
                "notificationSent" BOOLEAN DEFAULT FALSE,
                "createdAt" TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            )`);
        console.log("Tasks table checked/created.");

        // Create notifications table
        await client.query(`
            CREATE TABLE IF NOT EXISTS notifications (
                id SERIAL PRIMARY KEY,
                "userId" INTEGER REFERENCES users(id),
                text TEXT NOT NULL,
                datetime TEXT NOT NULL,
                "clientId" INTEGER,
                "clientName" TEXT,
                sent BOOLEAN DEFAULT 0,
                type TEXT,
                "createdAt" TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            )`);
        console.log("Notifications table checked/created.");

        // Seed initial data only if users table is empty
        const res = await client.query('SELECT COUNT(*) FROM users');
        if (res.rows[0].count === '0') {
            console.log('Seeding initial users...');
            const salt = bcrypt.genSaltSync(10);
            const adminPassword = bcrypt.hashSync("admin123", salt);
            const employeePassword = bcrypt.hashSync("employee123", salt);

            await client.query('INSERT INTO users (name, email, password, role) VALUES ($1, $2, $3, $4)', ["Admin User", "admin@example.com", adminPassword, "admin"]);
            await client.query('INSERT INTO users (name, email, password, role) VALUES ($1, $2, $3, $4)', ["Employee User", "employee@example.com", employeePassword, "employee"]);
            
            console.log("Users table seeded.");
        }

    } catch (err) {
        console.error('Error during database initialization:', err);
    } finally {
        client.release();
    }
};

// قم باستدعاء الدالة عند بدء تشغيل الخادم
initializeDatabase().catch(console.error);

module.exports = pool;