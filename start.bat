@echo off
start "Backend" cmd /k "node server.js"
start "Demo" cmd /k "node demo-server.js"
echo Servers starting. Open http://localhost:8080/product.html
