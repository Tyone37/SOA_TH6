import express from 'express';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function createServices(filename = ':memory:') {
  const db = new DatabaseSync(filename);
  db.exec(`PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS products(id INTEGER PRIMARY KEY, name TEXT NOT NULL, price INTEGER NOT NULL, cost INTEGER NOT NULL, quantity INTEGER NOT NULL, category TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY AUTOINCREMENT, customer_name TEXT NOT NULL, customer_email TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS order_items(id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL REFERENCES orders(id), product_id INTEGER NOT NULL REFERENCES products(id), quantity INTEGER NOT NULL, unit_price INTEGER NOT NULL, cost INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS report_snapshots(kind TEXT PRIMARY KEY, generated_at TEXT NOT NULL, data TEXT NOT NULL);`);
  if (!db.prepare('SELECT id FROM products LIMIT 1').get()) {
    const seed = db.prepare('INSERT INTO products VALUES(?,?,?,?,?,?)');
    [[1,'Bàn phím cơ K68',890000,560000,24,'Phụ kiện'],[2,'Chuột không dây M3',420000,250000,35,'Phụ kiện'],[3,'Tai nghe Studio H2',1250000,850000,18,'Âm thanh'],[4,'Loa Bluetooth Mini',650000,400000,20,'Âm thanh'],[5,'Đèn bàn Focus',380000,210000,30,'Góc làm việc'],[6,'Giá đỡ laptop nhôm',290000,150000,40,'Góc làm việc']].forEach(p=>seed.run(...p));
  }
  const fail=(code,message)=>{const e=new Error(message);e.status=code;throw e;};
  const id=v=>{if(!/^\d+$/.test(String(v))||Number(v)<1||!Number.isSafeInteger(Number(v)))fail(400,'ID không hợp lệ');return Number(v);};
  const integer=(v,min=0)=>{if(!Number.isSafeInteger(v)||v<min)fail(400,`Giá trị phải là số nguyên từ ${min}`);return v;};
  const transaction=fn=>{db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}};
  const product=v=>db.prepare('SELECT * FROM products WHERE id=?').get(id(v))||fail(404,'Không tìm thấy sản phẩm');
  const order=v=>{const row=db.prepare('SELECT * FROM orders WHERE id=?').get(id(v));if(!row)fail(404,'Không tìm thấy đơn hàng');row.items=db.prepare('SELECT i.*, p.name FROM order_items i JOIN products p ON p.id=i.product_id WHERE order_id=?').all(row.id);row.total=row.items.reduce((s,i)=>s+i.quantity*i.unit_price,0);return row;};
  const orderReports=()=>db.prepare(`SELECT o.id,o.id AS order_id,o.customer_name,o.customer_email,o.created_at,SUM(i.quantity) AS total_quantity,SUM(i.quantity*i.unit_price) AS revenue,SUM(i.quantity*i.cost) AS cost,SUM(i.quantity*(i.unit_price-i.cost)) AS profit FROM orders o JOIN order_items i ON i.order_id=o.id WHERE o.status='completed' GROUP BY o.id ORDER BY o.id DESC`).all();
  const productReports=()=>db.prepare(`SELECT p.id,p.id AS product_id,p.name,COALESCE(SUM(CASE WHEN o.status='completed' THEN i.quantity ELSE 0 END),0) AS total_sold,COALESCE(SUM(CASE WHEN o.status='completed' THEN i.quantity*i.unit_price ELSE 0 END),0) AS revenue,COALESCE(SUM(CASE WHEN o.status='completed' THEN i.quantity*i.cost ELSE 0 END),0) AS cost,COALESCE(SUM(CASE WHEN o.status='completed' THEN i.quantity*(i.unit_price-i.cost) ELSE 0 END),0) AS profit FROM products p LEFT JOIN order_items i ON i.product_id=p.id LEFT JOIN orders o ON o.id=i.order_id GROUP BY p.id ORDER BY revenue DESC,p.id`).all();
  const apps=[express(),express(),express()];
  apps.forEach(app=>{app.disable('x-powered-by');app.use(express.json({limit:'100kb'}));app.get('/health',(_,res)=>res.json({status:'ok'}));});
  const [products,orders,reports]=apps;
  products.get('/products',(_,res)=>res.json(db.prepare('SELECT * FROM products ORDER BY id').all()));
  products.get('/products/:id',(req,res)=>res.json(product(req.params.id)));
  products.put('/products/:id',(req,res)=>{const p=product(req.params.id);const quantity=integer(req.body.quantity);db.prepare('UPDATE products SET quantity=? WHERE id=?').run(quantity,p.id);res.json(product(p.id));});
  orders.get('/orders',(_,res)=>res.json(db.prepare('SELECT id FROM orders ORDER BY id DESC').all().map(o=>order(o.id))));
  orders.get('/orders/:id',(req,res)=>res.json(order(req.params.id)));
  orders.post('/orders',(req,res)=>{const {customer_name,customer_email}=req.body;if(typeof customer_name!=='string'||!customer_name.trim()||customer_name.length>120||typeof customer_email!=='string'||customer_email.length>254||! /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer_email))fail(400,'Nhập tên và email khách hàng hợp lệ');const r=db.prepare('INSERT INTO orders(customer_name,customer_email) VALUES(?,?)').run(customer_name.trim(),customer_email.trim());res.status(201).json(order(Number(r.lastInsertRowid)));});
  orders.post('/order_items',(req,res)=>res.status(201).json(transaction(()=>{
    const o=order(req.body.order_id);if(o.status!=='pending'||o.items.length)fail(409,'Chỉ thêm sản phẩm một lần cho đơn đang chờ');
    const items=req.body.items || (req.body.product_id?[req.body]:null);if(!Array.isArray(items)||!items.length||items.length>100)fail(400,'Danh sách sản phẩm không hợp lệ');
    const seen=new Set();const validated=items.map(i=>{const p=product(i.product_id);if(seen.has(p.id))fail(400,'Sản phẩm bị trùng');seen.add(p.id);integer(i.quantity,1);if(p.quantity<i.quantity)fail(409,`${p.name} chỉ còn ${p.quantity} sản phẩm`);if(i.unit_price!==undefined&&i.unit_price!==p.price)fail(409,'Giá đã thay đổi, hãy tải lại sản phẩm');return {...i,p};});
    for(const i of validated){db.prepare('INSERT INTO order_items(order_id,product_id,quantity,unit_price,cost) VALUES(?,?,?,?,?)').run(o.id,i.p.id,i.quantity,i.p.price,i.p.cost);db.prepare('UPDATE products SET quantity=quantity-? WHERE id=?').run(i.quantity,i.p.id);}return order(o.id);
  })));
  orders.put('/orders/:id',(req,res)=>res.json(transaction(()=>{const o=order(req.params.id);const status=req.body.status;if(!['paid','shipping','completed','cancelled'].includes(status))fail(400,'Trạng thái không hợp lệ');if(status===o.status)return o;const allowed={pending:['paid','completed','cancelled'],paid:['shipping','cancelled'],shipping:['completed'],completed:[],cancelled:[]};if(!allowed[o.status].includes(status))fail(409,'Không thể chuyển sang trạng thái này');if(!o.items.length&&status!=='cancelled')fail(409,'Đơn hàng chưa có sản phẩm');if(status==='cancelled')for(const i of o.items)db.prepare('UPDATE products SET quantity=quantity+? WHERE id=?').run(i.quantity,i.product_id);db.prepare('UPDATE orders SET status=? WHERE id=?').run(status,o.id);return order(o.id);} )));
  for(const [kind,query] of [['orders',orderReports],['products',productReports]]){
    reports.get(`/reports/${kind}`,(_,res)=>res.json(query()));
    reports.get(`/reports/${kind}/:id`,(req,res)=>{const row=query().find(r=>r.id===id(req.params.id));if(!row)fail(404,'Không tìm thấy báo cáo');res.json(row);});
    reports.post(`/reports/${kind}`,(req,res)=>{const data=query();const generated_at=new Date().toISOString();db.prepare('INSERT INTO report_snapshots VALUES(?,?,?) ON CONFLICT(kind) DO UPDATE SET generated_at=excluded.generated_at,data=excluded.data').run(kind,generated_at,JSON.stringify(data));res.status(201).json({generated_at,data});});
  }
  products.use('/api/orders', (req,res)=>proxy(req,res,orders));
  products.use('/api/reports', (req,res)=>proxy(req,res,reports));
  // Mounted Express routers keep the browser on one origin; each service also listens independently.
  function proxy(req,res,target){req.url=req.originalUrl.replace(/^\/api\/(orders|reports)/,'')||'/';target(req,res);}
  products.use(express.static(fileURLToPath(new URL('../public',import.meta.url))));
  apps.forEach(app=>{app.use((req,res)=>res.status(404).json({message:'Không tìm thấy API'}));app.use((err,req,res,next)=>res.status(err.status||500).json({message:err.status?err.message:'Lỗi xử lý dữ liệu'}));});
  return {apps,db};
}

export function openServices(){mkdirSync(fileURLToPath(new URL('../data',import.meta.url)),{recursive:true});return createServices(fileURLToPath(new URL('../data/sales.sqlite',import.meta.url)));}
