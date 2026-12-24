import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServices} from '../src/app.js';

test('Quy trình mua hàng, tồn kho, hủy đơn và báo cáo',async()=>{
 const {apps,db}=createServices();const servers=apps.map(a=>a.listen(0));
 await Promise.all(servers.map(s=>new Promise(r=>s.listening?r():s.once('listening',r))));
 const call=async(service,path,method='GET',body)=>{const r=await fetch(`http://127.0.0.1:${servers[service].address().port}${path}`,{method,headers:{'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,data:await r.json()};};
 try{
 const initial=(await call(0,'/products/1')).data;
 assert.equal((await call(1,'/orders','POST',{customer_name:'A',customer_email:'bad'})).status,400);
 const create=async()=> (await call(1,'/orders','POST',{customer_name:'Nguyễn An',customer_email:'an@example.com'})).data;
 const o=await create();
 let r=await call(1,'/order_items','POST',{order_id:o.id,items:[{product_id:1,quantity:2,unit_price:initial.price},{product_id:2,quantity:999}]});
 assert.equal(r.status,409);assert.equal((await call(0,'/products/1')).data.quantity,initial.quantity);
 r=await call(1,'/order_items','POST',{order_id:o.id,items:[{product_id:1,quantity:2,unit_price:initial.price}]});assert.equal(r.status,201);
 assert.equal((await call(0,'/products/1')).data.quantity,initial.quantity-2);
 assert.equal((await call(1,'/order_items','POST',{order_id:o.id,items:[{product_id:1,quantity:1}]})).status,409);
 for(const status of ['paid','shipping','completed'])assert.equal((await call(1,'/orders/'+o.id,'PUT',{status})).status,200);
 for(let i=0;i<2;i++)assert.equal((await call(2,'/reports/orders','POST')).data.data.length,1);
 const report=(await call(2,'/reports/products/1')).data;assert.equal(report.total_sold,2);assert.equal(report.revenue,2*initial.price);assert.equal(report.cost,2*initial.cost);
 assert.equal((await call(1,'/orders/'+o.id,'PUT',{status:'cancelled'})).status,409);
 const other=await create();await call(1,'/order_items','POST',{order_id:other.id,items:[{product_id:1,quantity:3}]});
 await call(1,'/orders/'+other.id,'PUT',{status:'cancelled'});await call(1,'/orders/'+other.id,'PUT',{status:'cancelled'});
 assert.equal((await call(0,'/products/1')).data.quantity,initial.quantity-2);
 assert.equal((await call(0,'/api/orders/orders')).status,200);
 assert.equal((await call(0,'/api/reports/reports/products')).status,200);
 assert.equal((await call(0,'/products/1','PUT',{quantity:-1})).status,400);
 }finally{await Promise.all(servers.map(s=>new Promise(r=>s.close(r))));db.close();}
});
