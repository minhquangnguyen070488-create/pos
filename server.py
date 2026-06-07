import http.server
import socketserver
import json
import sqlite3
import os
import uuid
import datetime
import mimetypes
import re
from urllib.parse import urlparse, parse_qs

PORT = 8000
DB_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'pos.db')
PUBLIC_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'public')

class POSRequestHandler(http.server.BaseHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(204)
        self.end_headers()

    def do_GET(self):
        parsed_url = urlparse(self.path)
        path = parsed_url.path

        if path == '/api/products':
            self.handle_get_products()
        elif path == '/api/barista/orders':
            self.handle_get_barista_orders()
        elif path == '/api/dashboard/summary':
            self.handle_get_dashboard_summary()
        elif path == '/api/orders':
            self.handle_get_orders(parsed_url.query)
        else:
            match = re.match(r'^/api/orders/([^/]+)$', path)
            if match:
                order_id = match.group(1)
                self.handle_get_order_detail(order_id)
            else:
                self.handle_static_files()

    def do_POST(self):
        if self.path == '/api/auth/login':
            self.handle_login()
        elif self.path == '/api/orders':
            self.handle_create_order()
        else:
            self.send_error_json(404, "Endpoint not found")

    def do_PATCH(self):
        match = re.match(r'^/api/orders/([^/]+)/status$', self.path)
        if match:
            order_id = match.group(1)
            self.handle_update_order_status(order_id)
        else:
            self.send_error_json(404, "Endpoint not found")

    def handle_static_files(self):
        path = self.path.split('?')[0].split('#')[0]
        if path in ('/', '/login', '/pos', '/barista', '/dashboard', '/orders', '/unauthorized'):
            path = '/index.html'

        file_path = os.path.join(PUBLIC_DIR, path.lstrip('/'))

        if not os.path.exists(file_path) or os.path.isdir(file_path):
            file_path = os.path.join(PUBLIC_DIR, 'index.html')

        try:
            with open(file_path, 'rb') as f:
                content = f.read()
            mime_type, _ = mimetypes.guess_type(file_path)
            self.send_response(200)
            self.send_header('Content-Type', mime_type or 'application/octet-stream')
            self.send_header('Content-Length', str(len(content)))
            self.end_headers()
            self.wfile.write(content)
        except Exception as e:
            self.send_error_json(500, f"Error serving file: {str(e)}")

    def handle_get_products(self):
        try:
            conn = sqlite3.connect(DB_PATH)
            conn.row_factory = sqlite3.Row
            cursor = conn.cursor()
            cursor.execute("SELECT id, name, price, active FROM products WHERE active = 1 ORDER BY name ASC")
            products = [dict(row) for row in cursor.fetchall()]
            conn.close()

            self.send_json_response(200, products)
        except Exception as e:
            self.send_error_json(500, str(e))

    def handle_get_barista_orders(self):
        try:
            conn = sqlite3.connect(DB_PATH)
            conn.row_factory = sqlite3.Row
            cursor = conn.cursor()
            
            cursor.execute("""
                SELECT id, order_number, status, payment_method, total_amount, created_at 
                FROM orders 
                WHERE status IN ('PAID', 'PREPARING', 'READY') 
                ORDER BY created_at ASC
            """)
            orders = [dict(row) for row in cursor.fetchall()]

            for order in orders:
                cursor.execute("""
                    SELECT oi.id, oi.product_id, p.name as product_name, oi.quantity, oi.unit_price
                    FROM order_items oi
                    JOIN products p ON oi.product_id = p.id
                    WHERE oi.order_id = ?
                """, (order['id'],))
                order['items'] = [dict(row) for row in cursor.fetchall()]

            conn.close()
            self.send_json_response(200, orders)
        except Exception as e:
            self.send_error_json(500, str(e))

    def handle_get_dashboard_summary(self):
        try:
            conn = sqlite3.connect(DB_PATH)
            cursor = conn.cursor()

            today_str = datetime.datetime.now().strftime("%Y-%m-%d")

            cursor.execute("""
                SELECT SUM(total_amount) FROM orders 
                WHERE status = 'COMPLETED' AND strftime('%Y-%m-%d', created_at, 'localtime') = ?
            """, (today_str,))
            revenue = cursor.fetchone()[0] or 0.0

            cursor.execute("""
                SELECT COUNT(*) FROM orders 
                WHERE strftime('%Y-%m-%d', created_at, 'localtime') = ?
            """, (today_str,))
            total_orders = cursor.fetchone()[0] or 0

            cursor.execute("""
                SELECT status, COUNT(*) FROM orders 
                WHERE strftime('%Y-%m-%d', created_at, 'localtime') = ?
                GROUP BY status
            """, (today_str,))
            status_counts = dict(cursor.fetchall())

            cursor.execute("""
                SELECT p.name, SUM(oi.quantity) AS total_sold
                FROM order_items oi
                JOIN products p ON oi.product_id = p.id
                GROUP BY oi.product_id
                ORDER BY total_sold DESC
                LIMIT 5
            """)
            top_products = [{"name": row[0], "sold": row[1]} for row in cursor.fetchall()]

            conn.close()

            summary = {
                "todayRevenue": revenue,
                "totalOrders": total_orders,
                "paidOrders": status_counts.get("PAID", 0),
                "preparingOrders": status_counts.get("PREPARING", 0),
                "readyOrders": status_counts.get("READY", 0),
                "completedOrders": status_counts.get("COMPLETED", 0),
                "topProducts": top_products
            }
            self.send_json_response(200, summary)
        except Exception as e:
            self.send_error_json(500, str(e))

    def handle_get_orders(self, query_str):
        try:
            params = parse_qs(query_str)
            search_q = params.get('search', [None])[0]
            status_q = params.get('status', [None])[0]

            conn = sqlite3.connect(DB_PATH)
            conn.row_factory = sqlite3.Row
            cursor = conn.cursor()

            query = "SELECT id, order_number, status, payment_method, total_amount, created_at FROM orders WHERE 1=1"
            args = []

            if search_q:
                query += " AND order_number LIKE ?"
                args.append(f"%{search_q}%")
            if status_q and status_q != 'ALL':
                query += " AND status = ?"
                args.append(status_q)

            query += " ORDER BY created_at DESC LIMIT 20"
            cursor.execute(query, args)
            orders = [dict(row) for row in cursor.fetchall()]

            for order in orders:
                cursor.execute("""
                    SELECT oi.id, oi.product_id, p.name as product_name, oi.quantity, oi.unit_price
                    FROM order_items oi
                    JOIN products p ON oi.product_id = p.id
                    WHERE oi.order_id = ?
                """, (order['id'],))
                order['items'] = [dict(row) for row in cursor.fetchall()]

            conn.close()
            self.send_json_response(200, orders)
        except Exception as e:
            self.send_error_json(500, str(e))

    def handle_get_order_detail(self, order_id):
        try:
            conn = sqlite3.connect(DB_PATH)
            conn.row_factory = sqlite3.Row
            cursor = conn.cursor()
            
            cursor.execute("SELECT order_number, status, payment_method, total_amount, created_at FROM orders WHERE id = ?", (order_id,))
            order_row = cursor.fetchone()
            if not order_row:
                conn.close()
                self.send_error_json(404, "Order not found")
                return

            order = dict(order_row)

            cursor.execute("""
                SELECT p.name, oi.quantity, oi.unit_price as unitPrice
                FROM order_items oi
                JOIN products p ON oi.product_id = p.id
                WHERE oi.order_id = ?
            """, (order_id,))
            order['items'] = [dict(row) for row in cursor.fetchall()]
            
            response = {
                "orderNumber": order["order_number"],
                "status": order["status"],
                "paymentMethod": order["payment_method"],
                "totalAmount": order["total_amount"],
                "createdAt": order["created_at"],
                "items": order["items"]
            }

            conn.close()
            self.send_json_response(200, response)
        except Exception as e:
            self.send_error_json(500, str(e))

    def handle_login(self):
        data = self.read_json_body()
        if not data:
            return

        email = data.get('email')
        password = data.get('password')

        if not email or not password:
            self.send_error_json(400, "Email and password are required")
            return

        if email == "cashier@coffee.com" and password == "123456":
            user_info = {"id": "1", "name": "Cashier", "role": "CASHIER"}
        elif email == "barista@coffee.com" and password == "123456":
            user_info = {"id": "2", "name": "Barista John", "role": "BARISTA"}
        elif email == "manager@coffee.com" and password == "123456":
            user_info = {"id": "3", "name": "Manager Lisa", "role": "MANAGER"}
        else:
            self.send_error_json(401, "Invalid email or password")
            return

        response = {
            "user": user_info,
            "token": "jwt_token_" + user_info["role"].lower()
        }
        self.send_json_response(200, response)

    def handle_create_order(self):
        data = self.read_json_body()
        if not data:
            return

        payment_method = data.get('paymentMethod')
        total_amount = data.get('totalAmount')
        items = data.get('items')

        if not payment_method or total_amount is None or not items:
            self.send_error_json(400, "Missing required order fields")
            return

        try:
            conn = sqlite3.connect(DB_PATH)
            cursor = conn.cursor()

            today_str = datetime.datetime.now().strftime("%Y%m%d")
            like_pattern = f"ORD-{today_str}-%"
            cursor.execute("SELECT COUNT(*) FROM orders WHERE order_number LIKE ?", (like_pattern,))
            today_count = cursor.fetchone()[0]
            next_seq = today_count + 1
            order_number = f"ORD-{today_str}-{next_seq:04d}"

            order_id = str(uuid.uuid4())
            status = 'PAID'

            cursor.execute("""
                INSERT INTO orders (id, order_number, status, payment_method, total_amount)
                VALUES (?, ?, ?, ?, ?)
            """, (order_id, order_number, status, payment_method, total_amount))

            for item in items:
                item_id = str(uuid.uuid4())
                cursor.execute("""
                    INSERT INTO order_items (id, order_id, product_id, quantity, unit_price)
                    VALUES (?, ?, ?, ?, ?)
                """, (item_id, order_id, item.get('productId'), item.get('quantity'), item.get('unitPrice')))

            conn.commit()
            conn.close()

            self.send_json_response(200, {
                "success": True,
                "orderId": order_id,
                "orderNumber": order_number
            })
        except Exception as e:
            self.send_error_json(500, str(e))

    def handle_update_order_status(self, order_id):
        data = self.read_json_body()
        if not data:
            return

        new_status = data.get('status')
        if not new_status:
            self.send_error_json(400, "Status is required")
            return

        try:
            conn = sqlite3.connect(DB_PATH)
            cursor = conn.cursor()

            cursor.execute("SELECT status FROM orders WHERE id = ?", (order_id,))
            row = cursor.fetchone()
            if not row:
                conn.close()
                self.send_error_json(404, "Order not found")
                return

            current_status = row[0]

            is_valid = False
            if current_status == 'PAID' and new_status == 'PREPARING':
                is_valid = True
            elif current_status == 'PREPARING' and new_status == 'READY':
                is_valid = True
            elif current_status == 'READY' and new_status == 'COMPLETED':
                is_valid = True

            if not is_valid:
                conn.close()
                self.send_error_json(400, f"Cannot transition status from {current_status} to {new_status}")
                return

            cursor.execute("UPDATE orders SET status = ? WHERE id = ?", (new_status, order_id))
            conn.commit()
            conn.close()

            self.send_json_response(200, {"success": True, "newStatus": new_status})
        except Exception as e:
            self.send_error_json(500, str(e))

    def read_json_body(self):
        try:
            content_length = int(self.headers.get('Content-Length', 0))
            body = self.rfile.read(content_length)
            return json.loads(body.decode('utf-8'))
        except Exception as e:
            self.send_error_json(400, f"Malformed JSON: {str(e)}")
            return None

    def send_json_response(self, status_code, data):
        self.send_response(status_code)
        self.send_header('Content-Type', 'application/json')
        response_bytes = json.dumps(data).encode('utf-8')
        self.send_header('Content-Length', str(len(response_bytes)))
        self.end_headers()
        self.wfile.write(response_bytes)

    def send_error_json(self, status_code, message):
        self.send_json_response(status_code, {"error": message})

if __name__ == '__main__':
    os.makedirs(PUBLIC_DIR, exist_ok=True)
    
    with socketserver.TCPServer(("", PORT), POSRequestHandler) as httpd:
        print(f"POS server running at http://localhost:{PORT}")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nShutting down server.")
