require("dotenv").config();
const express = require("express");
const session = require("express-session");
const SQLiteStore = require("connect-sqlite3")(session);
const Database = require("better-sqlite3");
const bcrypt = require("bcryptjs");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const path = require("path");
const fs = require("fs");

const app = express();
const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.join(__dirname, "data");
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new Database(path.join(DATA_DIR, "roomcardbd.sqlite"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 name TEXT NOT NULL,
 email TEXT NOT NULL UNIQUE COLLATE NOCASE,
 password_hash TEXT NOT NULL,
 role TEXT NOT NULL DEFAULT 'customer' CHECK(role IN ('customer','admin')),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS codes (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 code TEXT NOT NULL UNIQUE,
 status TEXT NOT NULL DEFAULT 'available' CHECK(status IN ('available','sold')),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS orders (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER NOT NULL REFERENCES users(id),
 quantity INTEGER NOT NULL CHECK(quantity > 0),
 status TEXT NOT NULL DEFAULT 'Pending' CHECK(status IN ('Pending','Processing','Delivered')),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 delivered_at TEXT
);
CREATE TABLE IF NOT EXISTS order_codes (
 order_id INTEGER NOT NULL REFERENCES orders(id),
 code_id INTEGER NOT NULL UNIQUE REFERENCES codes(id),
 PRIMARY KEY(order_id, code_id)
);
CREATE TABLE IF NOT EXISTS settings (
 key TEXT PRIMARY KEY,
 value TEXT NOT NULL
);
INSERT OR IGNORE INTO settings(key,value) VALUES ('price','0');
`);

const adminEmail = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
const adminPassword = process.env.ADMIN_PASSWORD || "";
if (adminEmail && adminPassword) {
 const existing = db.prepare("SELECT id FROM users WHERE email=?").get(adminEmail);
 if (!existing) {
   db.prepare("INSERT INTO users(name,email,password_hash,role) VALUES(?,?,?,'admin')")
     .run("Administrator", adminEmail, bcrypt.hashSync(adminPassword, 12));
 }
}

app.disable("x-powered-by");
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: false }));
app.use(session({
 secret: process.env.SESSION_SECRET || "development-only-change-this-secret",
 resave: false,
 saveUninitialized: false,
 store: new SQLiteStore({ db: "sessions.sqlite", dir: DATA_DIR }),
 cookie: { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 1000*60*60*24*7 }
}));
app.use("/api", rateLimit({ windowMs: 60*1000, limit: 120, standardHeaders: true, legacyHeaders: false }));

const publicUser = u => u ? ({ id:u.id, name:u.name, email:u.email, role:u.role }) : null;
function auth(req,res,next){ if(!req.session.user) return res.status(401).json({error:"Please log in first."}); next(); }
function admin(req,res,next){ if(!req.session.user || req.session.user.role!=="admin") return res.status(403).json({error:"Admin access required."}); next(); }
function cleanEmail(v){ return String(v||"").trim().toLowerCase(); }

app.get("/api/me",(req,res)=>res.json({user:publicUser(req.session.user)}));
app.get("/api/store",(req,res)=>{
 const available = db.prepare("SELECT COUNT(*) n FROM codes WHERE status='available'").get().n;
 const price = Number(db.prepare("SELECT value FROM settings WHERE key='price'").get().value || 0);
 res.json({storeName:process.env.STORE_NAME||"RoomCardBD",available,price,messengerUrl:process.env.MESSENGER_URL||"https://m.me/pmrchbd"});
});
app.post("/api/register", rateLimit({windowMs:15*60*1000,limit:12}), (req,res)=>{
 const name=String(req.body.name||"").trim(), email=cleanEmail(req.body.email), password=String(req.body.password||"");
 if(name.length<2 || name.length>60 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length<8 || password.length>100)
   return res.status(400).json({error:"Enter a valid name/email and a password of at least 8 characters."});
 try {
  const info=db.prepare("INSERT INTO users(name,email,password_hash) VALUES(?,?,?)").run(name,email,bcrypt.hashSync(password,12));
  const user=db.prepare("SELECT id,name,email,role FROM users WHERE id=?").get(info.lastInsertRowid);
  req.session.user=user; res.json({user:publicUser(user)});
 } catch(e){ res.status(409).json({error:"This email is already registered."}); }
});
app.post("/api/login", rateLimit({windowMs:15*60*1000,limit:20}), (req,res)=>{
 const email=cleanEmail(req.body.email), password=String(req.body.password||"");
 const user=db.prepare("SELECT * FROM users WHERE email=?").get(email);
 if(!user || !bcrypt.compareSync(password,user.password_hash)) return res.status(401).json({error:"Email or password is incorrect."});
 req.session.regenerate(err=>{
  if(err) return res.status(500).json({error:"Could not start session."});
  req.session.user={id:user.id,name:user.name,email:user.email,role:user.role};
  res.json({user:publicUser(req.session.user)});
 });
});
app.post("/api/logout",(req,res)=>req.session.destroy(()=>res.json({ok:true})));

app.post("/api/orders",auth,(req,res)=>{
 const quantity=Number(req.body.quantity);
 if(!Number.isInteger(quantity)||quantity<1||quantity>100) return res.status(400).json({error:"Choose a quantity from 1 to 100."});
 const available=db.prepare("SELECT COUNT(*) n FROM codes WHERE status='available'").get().n;
 if(quantity>available) return res.status(400).json({error:`Only ${available} codes are currently available.`});
 const result=db.prepare("INSERT INTO orders(user_id,quantity) VALUES(?,?)").run(req.session.user.id,quantity);
 res.json({orderId:result.lastInsertRowid,quantity,status:"Pending"});
});
app.get("/api/my-orders",auth,(req,res)=>{
 const orders=db.prepare(`SELECT o.id,o.quantity,o.status,o.created_at,o.delivered_at,
  (SELECT COUNT(*) FROM order_codes oc WHERE oc.order_id=o.id) delivered_count
  FROM orders o WHERE o.user_id=? ORDER BY o.id DESC`).all(req.session.user.id);
 const getCodes=db.prepare(`SELECT c.code FROM order_codes oc JOIN codes c ON c.id=oc.code_id WHERE oc.order_id=? ORDER BY c.id`);
 res.json({orders:orders.map(o=>({...o,codes:o.status==="Delivered"?getCodes.all(o.id).map(x=>x.code):[]}))});
});
app.get("/api/admin/summary",admin,(req,res)=>{
 const counts={
  available:db.prepare("SELECT COUNT(*) n FROM codes WHERE status='available'").get().n,
  sold:db.prepare("SELECT COUNT(*) n FROM codes WHERE status='sold'").get().n,
  pending:db.prepare("SELECT COUNT(*) n FROM orders WHERE status='Pending'").get().n,
  processing:db.prepare("SELECT COUNT(*) n FROM orders WHERE status='Processing'").get().n,
  delivered:db.prepare("SELECT COUNT(*) n FROM orders WHERE status='Delivered'").get().n,
  customers:db.prepare("SELECT COUNT(*) n FROM users WHERE role='customer'").get().n
 };
 const price=Number(db.prepare("SELECT value FROM settings WHERE key='price'").get().value||0);
 res.json({counts,price});
});
app.get("/api/admin/orders",admin,(req,res)=>{
 const rows=db.prepare(`SELECT o.id,o.quantity,o.status,o.created_at,u.name,u.email,
 (SELECT COUNT(*) FROM order_codes oc WHERE oc.order_id=o.id) delivered_count
 FROM orders o JOIN users u ON u.id=o.user_id ORDER BY o.id DESC`).all();
 res.json({orders:rows});
});
app.get("/api/admin/codes",admin,(req,res)=>{
 res.json({codes:db.prepare("SELECT id,code,status,created_at FROM codes ORDER BY id DESC LIMIT 500").all()});
});
app.post("/api/admin/codes",admin,(req,res)=>{
 const lines=String(req.body.codes||"").split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
 if(!lines.length||lines.length>1000) return res.status(400).json({error:"Paste between 1 and 1000 codes, one per line."});
 const add=db.prepare("INSERT OR IGNORE INTO codes(code) VALUES(?)");
 const tx=db.transaction(items=>{let n=0; for(const code of items){if(code.length>200) continue; n+=add.run(code).changes;} return n;});
 res.json({added:tx(lines),submitted:lines.length});
});
app.delete("/api/admin/codes/:id",admin,(req,res)=>{
 const row=db.prepare("SELECT status FROM codes WHERE id=?").get(Number(req.params.id));
 if(!row) return res.status(404).json({error:"Code not found."});
 if(row.status==="sold") return res.status(400).json({error:"Sold codes cannot be deleted from here."});
 db.prepare("DELETE FROM codes WHERE id=?").run(Number(req.params.id)); res.json({ok:true});
});
app.post("/api/admin/price",admin,(req,res)=>{
 const price=Number(req.body.price);
 if(!Number.isFinite(price)||price<0||price>1000000) return res.status(400).json({error:"Enter a valid price."});
 db.prepare("UPDATE settings SET value=? WHERE key='price'").run(String(price));
 res.json({price});
});
app.post("/api/admin/orders/:id/status",admin,(req,res)=>{
 const id=Number(req.params.id), status=String(req.body.status||"");
 if(!["Pending","Processing"].includes(status)) return res.status(400).json({error:"Use Pending or Processing. Deliver orders using code selection."});
 const order=db.prepare("SELECT status FROM orders WHERE id=?").get(id);
 if(!order) return res.status(404).json({error:"Order not found."});
 if(order.status==="Delivered") return res.status(400).json({error:"Delivered orders cannot be changed."});
 db.prepare("UPDATE orders SET status=? WHERE id=?").run(status,id); res.json({ok:true});
});
app.post("/api/admin/orders/:id/deliver",admin,(req,res)=>{
 const id=Number(req.params.id), ids=Array.isArray(req.body.codeIds)?req.body.codeIds.map(Number):[];
 const order=db.prepare("SELECT * FROM orders WHERE id=?").get(id);
 if(!order) return res.status(404).json({error:"Order not found."});
 if(order.status==="Delivered") return res.status(400).json({error:"This order is already delivered."});
 if(ids.length!==order.quantity || ids.some(x=>!Number.isInteger(x)) || new Set(ids).size!==ids.length)
  return res.status(400).json({error:`Select exactly ${order.quantity} different codes.`});
 const deliver=db.transaction(()=>{
  const placeholders=ids.map(()=>"?").join(",");
  const rows=db.prepare(`SELECT id FROM codes WHERE status='available' AND id IN (${placeholders})`).all(...ids);
  if(rows.length!==order.quantity) throw new Error("One or more selected codes are no longer available. Refresh and try again.");
  const update=db.prepare("UPDATE codes SET status='sold' WHERE id=? AND status='available'");
  const link=db.prepare("INSERT INTO order_codes(order_id,code_id) VALUES(?,?)");
  for(const cid of ids){ if(update.run(cid).changes!==1) throw new Error("A selected code is no longer available."); link.run(id,cid); }
  db.prepare("UPDATE orders SET status='Delivered',delivered_at=CURRENT_TIMESTAMP WHERE id=?").run(id);
 });
 try { deliver(); res.json({ok:true,status:"Delivered"}); } catch(e){ res.status(409).json({error:e.message}); }
});
app.get("*",(req,res)=>res.sendFile(path.join(__dirname,"public","index.html")));
app.listen(PORT,()=>console.log(`RoomCardBD running on http://localhost:${PORT}`));
