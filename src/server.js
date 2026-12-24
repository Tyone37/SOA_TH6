import { openServices } from './app.js';
const {apps,db}=openServices();
const servers=apps.map((app,i)=>app.listen(3001+i,()=>console.log(`Dịch vụ ${['sản phẩm & giao diện','đơn hàng','báo cáo'][i]}: http://localhost:${3001+i}`)));
servers.forEach(s=>s.on('error',e=>{console.error(e.message);process.exitCode=1;servers.forEach(server=>server.close());}));
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{servers.forEach(s=>s.close());db.close();});
