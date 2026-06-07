// ==========================================
// 1. ZUSTAND-LIKE STORE IMPLEMENTATION
// ==========================================
const createCartStore = () => {
    let state = {
        items: [] // CartItem { productId, name, price, quantity }
    };
    const listeners = new Set();

    const getState = () => state;
    
    const subscribe = (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
    };

    const setState = (newState) => {
        state = { ...state, ...newState };
        listeners.forEach(listener => listener(state));
    };

    const actions = {
        addItem: (product) => {
            const items = [...state.items];
            const existingItem = items.find(item => item.productId === product.id);

            if (existingItem) {
                existingItem.quantity += 1;
            } else {
                items.push({
                    productId: product.id,
                    name: product.name,
                    price: product.price,
                    quantity: 1
                });
            }
            setState({ items });
        },
        removeItem: (productId) => {
            const items = state.items.filter(item => item.productId !== productId);
            setState({ items });
        },
        increaseQuantity: (productId) => {
            const items = state.items.map(item => {
                if (item.productId === productId) {
                    return { ...item, quantity: item.quantity + 1 };
                }
                return item;
            });
            setState({ items });
        },
        decreaseQuantity: (productId) => {
            const items = state.items.map(item => {
                if (item.productId === productId) {
                    const newQty = item.quantity - 1;
                    return newQty > 0 ? { ...item, quantity: newQty } : null;
                }
                return item;
            }).filter(Boolean);
            setState({ items });
        },
        clearCart: () => {
            setState({ items: [] });
        },
        calculateTotal: () => {
            return state.items.reduce((sum, item) => sum + (item.price * item.quantity), 0);
        }
    };

    return { getState, subscribe, actions };
};

const cartStore = createCartStore();

// ==========================================
// 2. STATE & CONFIGURATION
// ==========================================
let allProducts = [];
let baristaInterval = null;
let dashboardInterval = null;
let activeOrders = []; // Cached list of orders in the barista queues
let historyOrders = []; // Cached list of historical orders

const getProductIcon = (name) => {
    const lowercase = name.toLowerCase();
    if (lowercase.includes('latte')) return '<i class="fa-solid fa-mug-hot"></i>';
    if (lowercase.includes('matcha')) return '<i class="fa-solid fa-leaf"></i>';
    if (lowercase.includes('mocha')) return '<i class="fa-solid fa-cookie-bite"></i>';
    if (lowercase.includes('espresso')) return '<i class="fa-solid fa-bolt"></i>';
    if (lowercase.includes('milk tea')) return '<i class="fa-solid fa-glass-water"></i>';
    if (lowercase.includes('tea')) return '<i class="fa-solid fa-mug-saucer"></i>';
    return '<i class="fa-solid fa-mug-hot"></i>';
};

const formatVND = (number) => {
    return new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(number);
};

// ==========================================
// 3. UI VIEWS ROUTER
// ==========================================
const views = {
    login: document.getElementById('view-login'),
    pos: document.getElementById('view-pos'),
    barista: document.getElementById('view-barista'),
    dashboard: document.getElementById('view-dashboard'),
    orders: document.getElementById('view-orders'),
    unauthorized: document.getElementById('view-unauthorized')
};

const header = document.getElementById('main-header');

const navigateTo = (viewName) => {
    // Hide all views
    Object.keys(views).forEach(key => {
        if (views[key]) {
            views[key].classList.add('hidden');
        }
    });

    // Remove active state from nav links
    document.getElementById('nav-pos').classList.remove('active-nav');
    document.getElementById('nav-barista').classList.remove('active-nav');
    document.getElementById('nav-dashboard').classList.remove('active-nav');
    document.getElementById('nav-orders').classList.remove('active-nav');

    const token = localStorage.getItem('token');
    const user = JSON.parse(localStorage.getItem('user') || '{}');

    if (!token && viewName !== 'login') {
        window.location.hash = '#login';
        return;
    }

    const isManager = user && user.role === 'MANAGER';
    document.querySelectorAll('.manager-only').forEach(el => {
        if (isManager) {
            el.classList.remove('hidden');
        } else {
            el.classList.add('hidden');
        }
    });

    if (viewName === 'login') {
        header.classList.add('hidden');
        views.login.classList.remove('hidden');
        stopBaristaPolling();
        stopDashboardPolling();
    } else if (viewName === 'pos') {
        header.classList.remove('hidden');
        views.pos.classList.remove('hidden');
        document.getElementById('nav-pos').classList.add('active-nav');
        updateHeaderUserInfo(user);
        loadProducts();
        stopBaristaPolling();
        stopDashboardPolling();
    } else if (viewName === 'barista') {
        if (user.role !== 'BARISTA' && user.role !== 'MANAGER') {
            window.location.hash = '#unauthorized';
            return;
        }
        header.classList.remove('hidden');
        views.barista.classList.remove('hidden');
        document.getElementById('nav-barista').classList.add('active-nav');
        updateHeaderUserInfo(user);
        startBaristaPolling();
        stopDashboardPolling();
    } else if (viewName === 'dashboard') {
        if (user.role !== 'MANAGER') {
            window.location.hash = '#unauthorized';
            return;
        }
        header.classList.remove('hidden');
        views.dashboard.classList.remove('hidden');
        document.getElementById('nav-dashboard').classList.add('active-nav');
        updateHeaderUserInfo(user);
        stopBaristaPolling();
        startDashboardPolling();
    } else if (viewName === 'orders') {
        if (user.role !== 'MANAGER') {
            window.location.hash = '#unauthorized';
            return;
        }
        header.classList.remove('hidden');
        views.orders.classList.remove('hidden');
        document.getElementById('nav-orders').classList.add('active-nav');
        updateHeaderUserInfo(user);
        stopBaristaPolling();
        stopDashboardPolling();
        loadOrdersHistory();
    } else if (viewName === 'unauthorized') {
        header.classList.remove('hidden');
        views.unauthorized.classList.remove('hidden');
        stopBaristaPolling();
        stopDashboardPolling();
    }
};

const updateHeaderUserInfo = (user) => {
    document.getElementById('user-display-name').textContent = user.name || 'User';
    document.getElementById('user-role-tag').textContent = user.role || 'CASHIER';
};

// Hash Router Listener
window.addEventListener('hashchange', () => {
    const hash = window.location.hash.replace('#', '') || 'login';
    navigateTo(hash);
});

// Initial load check
document.addEventListener('DOMContentLoaded', () => {
    const hash = window.location.hash.replace('#', '') || 'login';
    navigateTo(hash);
});

// Unauthorized screen back button
document.getElementById('unauthorized-back-btn').addEventListener('click', () => {
    window.location.hash = '#pos';
});

// Navigation Click Events
document.getElementById('nav-pos').addEventListener('click', () => {
    window.location.hash = '#pos';
});
document.getElementById('nav-barista').addEventListener('click', () => {
    window.location.hash = '#barista';
});
document.getElementById('nav-dashboard').addEventListener('click', () => {
    window.location.hash = '#dashboard';
});
document.getElementById('nav-orders').addEventListener('click', () => {
    window.location.hash = '#orders';
});

// ==========================================
// 4. API HANDLERS & FETCHERS
// ==========================================
const loadProducts = async () => {
    const grid = document.getElementById('product-grid');
    try {
        const res = await fetch('/api/products');
        if (!res.ok) throw new Error("Không thể tải danh sách sản phẩm.");
        allProducts = await res.json();
        renderProducts(allProducts);
    } catch (err) {
        grid.innerHTML = `<div class="error-message">Lỗi: ${err.message}</div>`;
    }
};

const renderProducts = (products) => {
    const grid = document.getElementById('product-grid');
    if (products.length === 0) {
        grid.innerHTML = '<div class="empty-cart-state"><p>Không tìm thấy sản phẩm nào.</p></div>';
        return;
    }

    grid.innerHTML = products.map(product => `
        <div class="product-card" data-id="${product.id}">
            <div class="product-img">
                ${getProductIcon(product.name)}
            </div>
            <div class="product-name">${product.name}</div>
            <div class="product-price">${formatVND(product.price)}</div>
        </div>
    `).join('');

    grid.querySelectorAll('.product-card').forEach(card => {
        card.addEventListener('click', () => {
            const id = card.getAttribute('data-id');
            const product = allProducts.find(p => p.id === id);
            if (product) {
                cartStore.actions.addItem(product);
            }
        });
    });
};

// Barista Polling
const startBaristaPolling = () => {
    fetchBaristaOrders();
    baristaInterval = setInterval(fetchBaristaOrders, 30000); 
};

const stopBaristaPolling = () => {
    if (baristaInterval) {
        clearInterval(baristaInterval);
        baristaInterval = null;
    }
};

const fetchBaristaOrders = async () => {
    const statusText = document.getElementById('barista-status');
    try {
        const res = await fetch('/api/barista/orders');
        if (!res.ok) throw new Error("Network error");
        const orders = await res.json();
        
        activeOrders = orders;
        statusText.innerHTML = '<i class="fa-solid fa-circle-check" style="color: var(--success-color)"></i> Đồng bộ thành công';
        renderBaristaQueues(orders);
        
        const paidCount = orders.filter(o => o.status === 'PAID').length;
        updateBaristaBadge(paidCount);
    } catch (err) {
        statusText.innerHTML = '<i class="fa-solid fa-triangle-exclamation" style="color: var(--error-color)"></i> Lỗi kết nối';
    }
};

const updateBaristaBadge = (count) => {
    const badge = document.getElementById('barista-badge');
    if (count > 0) {
        badge.textContent = count;
        badge.classList.remove('hidden');
    } else {
        badge.classList.add('hidden');
    }
};

const renderBaristaQueues = (orders) => {
    const paidList = document.getElementById('queue-paid');
    const preparingList = document.getElementById('queue-preparing');
    const readyList = document.getElementById('queue-ready');

    const paidOrders = orders.filter(o => o.status === 'PAID');
    const preparingOrders = orders.filter(o => o.status === 'PREPARING');
    const readyOrders = orders.filter(o => o.status === 'READY');

    document.getElementById('count-paid').textContent = paidOrders.length;
    document.getElementById('count-preparing').textContent = preparingOrders.length;
    document.getElementById('count-ready').textContent = readyOrders.length;

    const renderList = (container, listOrders, buttonHtmlGenerator) => {
        if (listOrders.length === 0) {
            container.innerHTML = `
                <div class="empty-queue-state" style="padding: 40px 10px;">
                    <p style="font-size: 13px;">Hàng đợi trống</p>
                </div>
            `;
            return;
        }

        container.innerHTML = listOrders.map(order => {
            const itemsSummary = order.items.map(item => `
                <div class="barista-item">
                    <span>${item.product_name}</span>
                    <span class="barista-item-qty">x${item.quantity}</span>
                </div>
            `).join('');

            return `
                <div class="order-card" data-order-id="${order.id}" data-status="${order.status}">
                    <div class="order-card-header">
                        <div>
                            <div class="order-number">${order.order_number}</div>
                        </div>
                        <span class="order-method-badge">${order.payment_method}</span>
                    </div>
                    <div class="order-items-list">
                        ${itemsSummary}
                    </div>
                    <div class="order-card-footer">
                        ${buttonHtmlGenerator(order.id)}
                    </div>
                </div>
            `;
        }).join('');

        container.querySelectorAll('.order-card').forEach(card => {
            card.addEventListener('click', (e) => {
                if (e.target.closest('button')) return;
                const orderId = card.getAttribute('data-order-id');
                const order = activeOrders.find(o => o.id === orderId);
                if (order) {
                    openDetailDrawer(order);
                }
            });
        });
    };

    renderList(paidList, paidOrders, (id) => `
        <button class="btn btn-primary btn-block update-status-btn" data-id="${id}" data-next-status="PREPARING">
            Bắt đầu pha chế
        </button>
    `);

    renderList(preparingList, preparingOrders, (id) => `
        <button class="btn btn-primary btn-block update-status-btn" data-id="${id}" data-next-status="READY" style="background-color: var(--accent-color);">
            Sẵn sàng giao
        </button>
    `);

    renderList(readyList, readyOrders, (id) => `
        <button class="btn btn-primary btn-block update-status-btn" data-id="${id}" data-next-status="COMPLETED" style="background-color: var(--success-color); box-shadow: 0 4px 14px var(--success-glow);">
            Hoàn thành
        </button>
    `);

    document.querySelectorAll('.update-status-btn').forEach(btn => {
        btn.addEventListener('click', async (e) => {
            e.stopPropagation();
            const id = btn.getAttribute('data-id');
            const nextStatus = btn.getAttribute('data-next-status');
            
            btn.disabled = true;
            btn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i>';

            try {
                const res = await fetch(`/api/orders/${id}/status`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ status: nextStatus })
                });

                if (!res.ok) {
                    const errorData = await res.json();
                    throw new Error(errorData.error || "Không thể cập nhật trạng thái.");
                }

                fetchBaristaOrders();
            } catch (err) {
                alert("Lỗi: " + err.message);
                btn.disabled = false;
                btn.textContent = "Thử lại";
            }
        });
    });
};

// ==========================================
// 5. MANAGER DASHBOARD OPERATIONS
// ==========================================
const startDashboardPolling = () => {
    fetchDashboardData();
    dashboardInterval = setInterval(fetchDashboardData, 60000); 
};

const stopDashboardPolling = () => {
    if (dashboardInterval) {
        clearInterval(dashboardInterval);
        dashboardInterval = null;
    }
};

const fetchDashboardData = async () => {
    const statusText = document.getElementById('dashboard-status');
    try {
        const res = await fetch('/api/dashboard/summary');
        if (!res.ok) throw new Error("Không thể đồng bộ dữ liệu dashboard");
        const data = await res.json();
        
        statusText.innerHTML = '<i class="fa-solid fa-circle-check" style="color: var(--success-color)"></i> Cập nhật thành công';
        renderDashboard(data);
    } catch (err) {
        statusText.innerHTML = '<i class="fa-solid fa-triangle-exclamation" style="color: var(--error-color)"></i> Đồng bộ lỗi';
    }
};

const renderDashboard = (data) => {
    document.getElementById('stat-revenue').textContent = formatVND(data.todayRevenue);
    document.getElementById('stat-orders').textContent = data.totalOrders;
    
    const topProd = data.topProducts && data.topProducts[0] ? data.topProducts[0].name : '--';
    document.getElementById('stat-top-product').textContent = topProd;

    document.getElementById('stat-count-paid').textContent = data.paidOrders;
    document.getElementById('stat-count-preparing').textContent = data.preparingOrders;
    document.getElementById('stat-count-ready').textContent = data.readyOrders;
    document.getElementById('stat-count-completed').textContent = data.completedOrders;

    const topProdList = document.getElementById('dashboard-top-products');
    if (!data.topProducts || data.topProducts.length === 0) {
        topProdList.innerHTML = '<p style="padding: 16px; color: var(--text-muted);">Không có dữ liệu sản phẩm.</p>';
        return;
    }

    topProdList.innerHTML = data.topProducts.map((prod, idx) => `
        <div class="top-product-row">
            <span class="top-product-name">
                <span class="top-product-badge">${idx + 1}</span>
                ${prod.name}
            </span>
            <span class="top-product-sold">${prod.sold} ly</span>
        </div>
    `).join('');
};

// ==========================================
// 6. ORDER HISTORY OPERATIONS
// ==========================================
const loadOrdersHistory = async () => {
    const searchVal = document.getElementById('order-history-search').value.trim();
    const filterVal = document.getElementById('order-history-filter').value;
    const tbody = document.getElementById('orders-history-table-body');
    const emptyState = document.getElementById('orders-history-empty');

    tbody.innerHTML = `
        <tr>
            <td colspan="5" style="text-align: center; padding: 40px; color: var(--text-secondary);">
                <i class="fa-solid fa-circle-notch fa-spin"></i> Đang tìm kiếm lịch sử đơn hàng...
            </td>
        </tr>
    `;
    emptyState.classList.add('hidden');

    try {
        const queryParams = new URLSearchParams();
        if (searchVal) queryParams.append('search', searchVal);
        if (filterVal) queryParams.append('status', filterVal);

        const res = await fetch('/api/orders?' + queryParams.toString());
        if (!res.ok) throw new Error("Lỗi khi tải danh sách đơn hàng.");
        
        const orders = await res.json();
        historyOrders = orders;

        if (orders.length === 0) {
            tbody.innerHTML = '';
            emptyState.classList.remove('hidden');
            return;
        }

        tbody.innerHTML = orders.map(order => {
            const created = new Date(order.created_at);
            const timeStr = created.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) + ' ' + created.toLocaleDateString('vi-VN');
            const statusClass = order.status.toLowerCase();

            return `
                <tr data-order-id="${order.id}">
                    <td style="font-weight: 700; color: var(--accent-color);">${order.order_number}</td>
                    <td>${timeStr}</td>
                    <td><span class="status-pill ${statusClass}">${order.status}</span></td>
                    <td style="font-weight: 600;">${order.payment_method}</td>
                    <td style="font-weight: 700; color: var(--text-primary);">${formatVND(order.total_amount)}</td>
                </tr>
            `;
        }).join('');

        tbody.querySelectorAll('tr').forEach(row => {
            row.addEventListener('click', () => {
                const orderId = row.getAttribute('data-order-id');
                const order = historyOrders.find(o => o.id === orderId);
                if (order) {
                    openDetailDrawer(order);
                }
            });
        });

    } catch (err) {
        tbody.innerHTML = `
            <tr>
                <td colspan="5" style="text-align: center; color: var(--error-color); padding: 20px;">
                    ${err.message}
                </td>
            </tr>
        `;
    }
};

document.getElementById('order-history-filter').addEventListener('change', loadOrdersHistory);
document.getElementById('order-history-search').addEventListener('input', loadOrdersHistory);

// ==========================================
// 7. DETAIL DRAWER MANAGEMENT
// ==========================================
const detailDrawer = document.getElementById('detail-drawer');

const openDetailDrawer = (order) => {
    document.getElementById('drawer-order-number').textContent = order.order_number || order.orderNumber;
    
    const createdDate = new Date(order.created_at || order.createdAt);
    const timeStr = createdDate.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) + ' - ' + createdDate.toLocaleDateString('vi-VN');
    document.getElementById('drawer-created-time').textContent = timeStr;
    
    const statusBadge = document.getElementById('drawer-status-badge');
    statusBadge.textContent = order.status;
    statusBadge.className = 'role-badge';
    if (order.status === 'PAID') statusBadge.style.borderColor = 'hsl(200, 85%, 50%)';
    else if (order.status === 'PREPARING') statusBadge.style.borderColor = 'var(--accent-color)';
    else if (order.status === 'READY') statusBadge.style.borderColor = 'var(--success-color)';
    else statusBadge.style.borderColor = 'var(--border-color)';
    
    const listContainer = document.getElementById('drawer-items-list');
    listContainer.innerHTML = order.items.map(item => `
        <div class="barista-item">
            <span>${item.product_name || item.name}</span>
            <span class="barista-item-qty">x${item.quantity}</span>
        </div>
    `).join('');

    detailDrawer.classList.remove('hidden');
};

const closeDetailDrawer = () => {
    detailDrawer.classList.add('hidden');
};

document.getElementById('close-drawer-btn').addEventListener('click', closeDetailDrawer);
document.getElementById('close-drawer-overlay').addEventListener('click', closeDetailDrawer);

// ==========================================
// 8. CART RENDER & EVENTS
// ==========================================
const renderCart = (state) => {
    const container = document.getElementById('cart-items');
    const totalEl = document.getElementById('cart-total');
    const checkoutBtn = document.getElementById('checkout-btn');

    if (state.items.length === 0) {
        container.innerHTML = `
            <div class="empty-cart-state">
                <i class="fa-solid fa-basket-shopping"></i>
                <p>Chưa có món nào trong giỏ hàng</p>
            </div>
        `;
        totalEl.textContent = '0đ';
        checkoutBtn.disabled = true;
        return;
    }

    container.innerHTML = state.items.map(item => `
        <div class="cart-item">
            <div class="cart-item-info">
                <div class="cart-item-name">${item.name}</div>
                <div class="cart-item-price">${formatVND(item.price * item.quantity)}</div>
            </div>
            <div class="cart-item-qty-control">
                <button class="qty-btn dec-qty" data-id="${item.productId}"><i class="fa-solid fa-minus"></i></button>
                <span class="qty-number">${item.quantity}</span>
                <button class="qty-btn inc-qty" data-id="${item.productId}"><i class="fa-solid fa-plus"></i></button>
            </div>
            <button class="cart-item-remove" data-id="${item.productId}"><i class="fa-regular fa-trash-can"></i></button>
        </div>
    `).join('');

    totalEl.textContent = formatVND(cartStore.actions.calculateTotal());
    checkoutBtn.disabled = false;

    container.querySelectorAll('.dec-qty').forEach(btn => {
        btn.addEventListener('click', () => cartStore.actions.decreaseQuantity(btn.getAttribute('data-id')));
    });
    container.querySelectorAll('.inc-qty').forEach(btn => {
        btn.addEventListener('click', () => cartStore.actions.increaseQuantity(btn.getAttribute('data-id')));
    });
    container.querySelectorAll('.cart-item-remove').forEach(btn => {
        btn.addEventListener('click', () => cartStore.actions.removeItem(btn.getAttribute('data-id')));
    });
};

cartStore.subscribe(renderCart);

document.getElementById('clear-cart-btn').addEventListener('click', () => {
    cartStore.actions.clearCart();
});

document.getElementById('product-search').addEventListener('input', (e) => {
    const query = e.target.value.toLowerCase().trim();
    const filtered = allProducts.filter(p => p.name.toLowerCase().includes(query));
    renderProducts(filtered);
});

// ==========================================
// 9. AUTHENTICATION & LOGIN FORM
// ==========================================
document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('login-email').value;
    const password = document.getElementById('login-password').value;
    const errorEl = document.getElementById('login-error');
    const submitBtn = document.getElementById('login-submit-btn');

    errorEl.classList.add('hidden');
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i> Đang đăng nhập...';

    try {
        const res = await fetch('/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password })
        });

        const data = await res.json();
        
        if (!res.ok) {
            throw new Error(data.error || "Đăng nhập thất bại.");
        }

        localStorage.setItem('token', data.token);
        localStorage.setItem('user', JSON.stringify(data.user));

        if (data.user.role === 'BARISTA') {
            window.location.hash = '#barista';
        } else if (data.user.role === 'MANAGER') {
            window.location.hash = '#dashboard';
        } else {
            window.location.hash = '#pos';
        }
    } catch (err) {
        errorEl.textContent = err.message;
        errorEl.classList.remove('hidden');
    } finally {
        submitBtn.disabled = false;
        submitBtn.innerHTML = '<span>Đăng Nhập</span> <i class="fa-solid fa-arrow-right-to-bracket"></i>';
    }
});

document.getElementById('logout-btn').addEventListener('click', () => {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    cartStore.actions.clearCart();
    window.location.hash = '#login';
});

// ==========================================
// 10. CHECKOUT FLOW
// ==========================================
const checkoutModal = document.getElementById('checkout-modal');
const successModal = document.getElementById('success-modal');

document.getElementById('checkout-btn').addEventListener('click', () => {
    const total = cartStore.actions.calculateTotal();
    document.getElementById('modal-checkout-total').textContent = formatVND(total);
    checkoutModal.classList.remove('hidden');
});

document.getElementById('close-checkout-modal').addEventListener('click', () => {
    checkoutModal.classList.add('hidden');
});

document.getElementById('confirm-payment-btn').addEventListener('click', async () => {
    const confirmBtn = document.getElementById('confirm-payment-btn');
    const paymentMethod = document.querySelector('input[name="payment-method"]:checked').value;
    const totalAmount = cartStore.actions.calculateTotal();
    const items = cartStore.getState().items.map(item => ({
        productId: item.productId,
        quantity: item.quantity,
        unitPrice: item.price
    }));

    confirmBtn.disabled = true;
    confirmBtn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i> Đang xử lý...';

    try {
        const res = await fetch('/api/orders', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ paymentMethod, totalAmount, items })
        });

        const data = await res.json();

        if (!res.ok) {
            throw new Error(data.error || "Tạo đơn hàng không thành công.");
        }

        checkoutModal.classList.add('hidden');
        document.getElementById('success-order-number').textContent = data.orderNumber;
        successModal.classList.remove('hidden');
        
        cartStore.actions.clearCart();
    } catch (err) {
        alert("Có lỗi xảy ra: " + err.message);
    } finally {
        confirmBtn.disabled = false;
        confirmBtn.textContent = 'Xác nhận thanh toán';
    }
});

document.getElementById('new-order-btn').addEventListener('click', () => {
    successModal.classList.add('hidden');
});

document.getElementById('print-receipt-btn').addEventListener('click', () => {
    alert("Hệ thống in hóa đơn đã được kích hoạt. Đang in hóa đơn...");
});
