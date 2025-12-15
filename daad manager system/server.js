const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const path = require('path');
const pool = require('./database.js');
const ExcelJS = require('exceljs');

const app = express();
const PORT = 3000;

const publicPath = path.join(__dirname, 'public');
// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static('public'));

app.use(session({
    secret: 'your-secret-key', // Replace with a real secret key
    resave: false,
    saveUninitialized: true,
    cookie: { secure: false } // Set to true if using HTTPS
}));

// Authorization Middleware
const authorize = (roles) => {
    return (req, res, next) => {
        if (req.session.user && roles.includes(req.session.user.role)) {
            return next();
        }
        return res.status(403).send('Access Denied');
    };
};

// --- API Routes ---

// Login
app.post('/api/login', async (req, res) => {
    const { email, password } = req.body;
    const sql = "SELECT * FROM users WHERE email = $1";
    try {
        const result = await pool.query(sql, [email]);
        const user = result.rows[0];
        if (!user) {
            return res.status(400).json({ "error": "Invalid credentials" });
        }
        const isMatch = bcrypt.compareSync(password, user.password);
        if (isMatch) {
            req.session.user = { id: user.id, name: user.name, role: user.role };
            res.json({ "message": "success", "role": user.role });
        }
    } catch (err) {
        res.status(500).json({ "error": "Server error" });
    }
});

// Logout
app.get('/api/logout', (req, res) => {
    req.session.destroy();
    res.redirect('/login.html');
});

// Get current user session
app.get('/api/user', (req, res) => {
    if (req.session.user) {
        res.json(req.session.user);
    } else {
        res.status(401).json({ error: 'Not authenticated' });
    }
});

// Get/Set user settings
app.get('/api/user/settings', authorize(['admin', 'employee']), async (req, res) => {
    const userId = req.session.user.id;
    try {
        const result = await pool.query('SELECT language FROM users WHERE id = $1', [userId]);
        const row = result.rows[0];
        if (!row) return res.status(404).json({ error: 'User not found.' });
        res.json({ language: row.language || 'en' });
    } catch (err) {
        res.status(500).json({ error: 'Could not retrieve settings.' });
    }
});

app.post('/api/user/settings', authorize(['admin', 'employee']), async (req, res) => {
    const userId = req.session.user.id;
    const { language } = req.body;
    if (!language) return res.status(400).json({ error: 'Language field is required.' });

    try {
        await pool.query('UPDATE users SET language = $1 WHERE id = $2', [language, userId]);
        res.json({ message: 'Settings updated.' });
    } catch (err) {
        res.status(500).json({ error: 'Could not save settings.' });
    }
});


// Get records
app.get('/api/records', authorize(['admin', 'employee']), async (req, res) => {
    let sql = `
        SELECT r.id, u.name as employee_name, r.client_name, r.service, r.amount, r.created_at
        FROM records r
        JOIN users u ON r.user_id = u.id
    `;
    const params = [];
    let paramIndex = 1;

    if (req.session.user.role === 'employee') {
        sql += ` WHERE r.user_id = $${paramIndex++}`;
        params.push(req.session.user.id);
    } else if (req.query.employee_id) { // Admin filter
        sql += ` WHERE r.user_id = $${paramIndex++}`;
        params.push(req.query.employee_id);
    }

    sql += " ORDER BY r.created_at DESC";

    try {
        const { rows } = await pool.query(sql, params);
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Add a record
app.post('/api/records', authorize(['employee']), async (req, res) => {
    const { client_name, service, amount } = req.body;
    const user_id = req.session.user.id;

    const sql = 'INSERT INTO records (user_id, client_name, service, amount) VALUES ($1, $2, $3, $4) RETURNING id';
    try {
        const result = await pool.query(sql, [user_id, client_name, service, amount]);
        res.json({ message: 'Record added successfully', id: result.rows[0].id });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Get all employees (for admin)
app.get('/api/employees', authorize(['admin']), async (req, res) => {
    try {
        const { rows } = await pool.query("SELECT id, name FROM users WHERE role = 'employee'");
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// --- Clients API ---
app.get('/api/clients', authorize(['admin', 'employee']), async (req, res) => {
    const userId = req.session.user.id;
    // Employees see only their clients, admin sees all
    const sql = req.session.user.role === 'admin' 
        ? `SELECT * FROM clients ORDER BY "engagementScore" DESC`
        : `SELECT * FROM clients WHERE "userId" = $1 ORDER BY "engagementScore" DESC`;
    const params = req.session.user.role === 'admin' ? [] : [userId];

    try {
        const { rows } = await pool.query(sql, params);
        // Parse JSON fields
        rows.forEach(row => {
            row.interactions = JSON.parse(row.interactions || '[]');
            row.tags = JSON.parse(row.tags || '[]');
            row.notificationsSent = JSON.parse(row.notificationsSent || '{}');
        });
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/clients', authorize(['admin', 'employee']), async (req, res) => {
    const { name, phone, category, status, tags, contactTimes, meeting, notes } = req.body;
    const userId = req.session.user.id;
    const sql = `INSERT INTO clients ("userId", name, phone, category, status, tags, "contactTimes", meeting, notes, "engagementScore", interactions, "notificationsSent") VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 0, '[]', '{}') RETURNING id`;
    try {
        const result = await pool.query(sql, [userId, name, phone, category, status, JSON.stringify(tags), contactTimes, meeting, notes]);
        res.json({ message: 'Client added', id: result.rows[0].id });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/clients/:id', authorize(['admin', 'employee']), async (req, res) => {
    const { id } = req.params;
    const { name, phone, category, status, tags, contactTimes, meeting, notes, engagementScore, interactions, notificationsSent } = req.body;
    const sql = `UPDATE clients SET name = $1, phone = $2, category = $3, status = $4, tags = $5, "contactTimes" = $6, meeting = $7, notes = $8, "engagementScore" = $9, interactions = $10, "notificationsSent" = $11 WHERE id = $12`;
    const params = [name, phone, category, status, JSON.stringify(tags), contactTimes, meeting, notes, engagementScore, JSON.stringify(interactions), JSON.stringify(notificationsSent), id];
    try {
        await pool.query(sql, params);
        res.json({ message: 'Client updated' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/clients/:id', authorize(['admin', 'employee']), async (req, res) => {
    const { id } = req.params;
    try {
        await pool.query('DELETE FROM clients WHERE id = $1', [id]);
        res.json({ message: 'Client deleted' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// --- Tasks API ---
app.get('/api/tasks', authorize(['admin', 'employee']), async (req, res) => {
    const userId = req.session.user.id;
    const sql = req.session.user.role === 'admin'
        ? `SELECT * FROM tasks ORDER BY datetime DESC`
        : `SELECT * FROM tasks WHERE "userId" = $1 ORDER BY datetime DESC`;
    const params = req.session.user.role === 'admin' ? [] : [userId];
    try {
        const { rows } = await pool.query(sql, params);
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/tasks', authorize(['admin', 'employee']), async (req, res) => {
    const { text, datetime, clientId, clientName } = req.body;
    const userId = req.session.user.id;
    const sql = `INSERT INTO tasks ("userId", text, datetime, "clientId", "clientName", completed, "notificationSent") VALUES ($1, $2, $3, $4, $5, false, false) RETURNING id`;
    try {
        const result = await pool.query(sql, [userId, text, datetime, clientId, clientName]);
        res.json({ message: 'Task added', id: result.rows[0].id });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/tasks/:id', authorize(['admin', 'employee']), async (req, res) => {
    const { id } = req.params;
    const { completed, notificationSent } = req.body;
    // Build query dynamically based on what is being updated
    let updates = [];
    let params = [];
    let paramIndex = 1;
    if (completed !== undefined) {
        updates.push(`completed = $${paramIndex++}`);
        params.push(completed);
    }
    if (notificationSent !== undefined) {
        updates.push(`"notificationSent" = $${paramIndex++}`);
        params.push(notificationSent);
    }
    if (updates.length === 0) {
        return res.status(400).json({ error: "No update fields provided" });
    }
    const sql = `UPDATE tasks SET ${updates.join(', ')} WHERE id = $${paramIndex++}`;
    params.push(id);
    try {
        await pool.query(sql, params);
        res.json({ message: 'Task updated' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/tasks/:id', authorize(['admin', 'employee']), async (req, res) => {
    const { id } = req.params;
    try {
        await pool.query('DELETE FROM tasks WHERE id = $1', [id]);
        res.json({ message: 'Task deleted' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// --- Notifications API ---
app.get('/api/notifications', authorize(['admin', 'employee']), async (req, res) => {
    const userId = req.session.user.id;
    const sql = req.session.user.role === 'admin'
        ? `SELECT * FROM notifications ORDER BY datetime DESC`
        : `SELECT * FROM notifications WHERE "userId" = $1 ORDER BY datetime DESC`;
    const params = req.session.user.role === 'admin' ? [] : [userId];
    try {
        const { rows } = await pool.query(sql, params);
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/notifications', authorize(['admin', 'employee']), async (req, res) => {
    const { text, datetime, clientId, clientName } = req.body;
    const userId = req.session.user.id;
    const sql = `INSERT INTO notifications ("userId", text, datetime, "clientId", "clientName", sent, type) VALUES ($1, $2, $3, $4, $5, false, 'custom') RETURNING id`;
    try {
        const result = await pool.query(sql, [userId, text, datetime, clientId, clientName]);
        res.json({ message: 'Notification added', id: result.rows[0].id });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/notifications/:id', authorize(['admin', 'employee']), async (req, res) => {
    const { id } = req.params;
    const { sent } = req.body;

    let updates = [];
    let params = [];
    let paramIndex = 1;
    if (sent !== undefined) {
        updates.push(`sent = $${paramIndex++}`);
        params.push(sent);
    }

    if (updates.length === 0) {
        return res.status(400).json({ error: "No update fields provided" });
    }
    const sql = `UPDATE notifications SET ${updates.join(', ')} WHERE id = $${paramIndex++}`;
    params.push(id);
    try {
        await pool.query(sql, params);
        res.json({ message: 'Notification updated' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/notifications/:id', authorize(['admin', 'employee']), async (req, res) => {
    const { id } = req.params;
    try {
        await pool.query('DELETE FROM notifications WHERE id = $1', [id]);
        res.json({ message: 'Notification deleted' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// --- Push Notifications API ---

// This is a placeholder for a real VAPID key pair.
// Generate these once using the web-push library.
const vapidKeys = {
    publicKey: "YOUR_PUBLIC_VAPID_KEY", // Replace with your key
    privateKey: "YOUR_PRIVATE_VAPID_KEY" // Replace with your key
};

// Endpoint to store the push subscription
app.post('/api/subscribe', authorize(['admin', 'employee']), async (req, res) => {
    const subscription = req.body;
    const userId = req.session.user.id;

    // Store the subscription in the user's record
    try {
        await pool.query('UPDATE users SET pushSubscription = $1 WHERE id = $2', [JSON.stringify(subscription), userId]);
        res.status(201).json({ message: 'Subscription saved.' });
    } catch (err) {
        console.error("Error saving push subscription:", err);
        res.status(500).json({ error: 'Could not save subscription.' });
    }
});

// Endpoint for the client to poll for notifications
app.get('/api/check-notifications', authorize(['admin', 'employee']), async (req, res) => {
    const userId = req.session.user.id;
    const now = new Date();
    const tolerance = 60 * 1000; // 1 minute window
    const notificationsToSend = [];

    try {
        // 1. Check for due tasks
        const tasksSql = `SELECT * FROM tasks WHERE "userId" = $1 AND completed = false AND "notificationSent" = false`;
        const tasksResult = await pool.query(tasksSql, [userId]);
        const tasks = tasksResult.rows;
        tasks.forEach(task => {
            const dueTime = new Date(task.datetime).getTime();
            if (now.getTime() >= dueTime - tolerance && now.getTime() <= dueTime + tolerance) {
                notificationsToSend.push({ type: 'task', data: task });
            }
        });

        // 2. Check for general reminders (add other checks like meetings here)
                if (now.getTime() >= reminderTime - tolerance && now.getTime() <= reminderTime + tolerance) {
                    notificationsToSend.push({ type: 'reminder', data: reminder });
                }
            });
            res.json(notificationsToSend);
        });
    });
});

// Excel Export
app.get('/api/export', authorize(['admin']), async (req, res) => {
    const workbook = new ExcelJS.Workbook();
    const allRecordsSheet = workbook.addWorksheet('All Records');

    // Get all records
    const recordsSql = `
        SELECT r.id, u.name as employee_name, r.client_name, r.service, r.amount, r.created_at
        FROM records r JOIN users u ON r.user_id = u.id ORDER BY u.name, r.created_at DESC
    `;
    const records = await new Promise((resolve, reject) => {
        db.all(recordsSql, [], (err, rows) => err ? reject(err) : resolve(rows));
    });

    // Add headers to "All Records" sheet
    allRecordsSheet.columns = [
        { header: 'Employee', key: 'employee_name', width: 20 },
        { header: 'Client', key: 'client_name', width: 20 },
        { header: 'Service', key: 'service', width: 25 },
        { header: 'Amount', key: 'amount', width: 10 },
        { header: 'Date', key: 'created_at', width: 20 }
    ];
    allRecordsSheet.addRows(records);

    // Get all employees
    const employeesSql = "SELECT id, name FROM users WHERE role = 'employee'";
    const employees = await new Promise((resolve, reject) => {
        db.all(employeesSql, [], (err, rows) => err ? reject(err) : resolve(rows));
    });

    // Create a sheet for each employee
    for (const employee of employees) {
        const employeeSheet = workbook.addWorksheet(employee.name);
        const employeeRecords = records.filter(r => r.employee_name === employee.name);

        employeeSheet.columns = [
            { header: 'Client', key: 'client_name', width: 20 },
            { header: 'Service', key: 'service', width: 25 },
            { header: 'Amount', key: 'amount', width: 10 },
            { header: 'Date', key: 'created_at', width: 20 }
        ];
        employeeSheet.addRows(employeeRecords);
    }

    res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
        'Content-Disposition',
        'attachment; filename=' + 'employee_records.xlsx'
    );

    await workbook.xlsx.write(res);
    res.end();
});


// --- Page Routes ---

// Serve the main SPA file for root and other client-side routes
const spaRoutes = ['/', '/dashboard', '/clients', '/tasks', '/analytics', '/notifications', '/settings', '/add-client', '/client-profile'];
app.get(spaRoutes, (req, res) => {
    if (!req.session.user) {
        return res.sendFile(path.join(publicPath, 'login.html'));
    }
    // If logged in, always serve the main app file. The frontend will handle routing.
    res.sendFile(path.join(__dirname, 'ستابي.html'));
});

app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
});