# NEXUS-GRID WORKSPACE — web server. Written by nexus-setup from /opt/nexus-grid/packaging/nginx/nexus-grid.conf.tpl;
# re-running nexus-setup rewrites it. Property of NEXUS-GRIDS · Author: Ritesh Vyas.

limit_req_zone $binary_remote_addr zone=nx_auth:10m rate=10r/m;
limit_req_zone $binary_remote_addr zone=nx_public:10m rate=30r/m;
map $http_upgrade $nx_conn { default upgrade; '' close; }

server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name @SERVER_NAME@;
    location / { return 301 https://$host$request_uri; }
}

server {
    listen 443 ssl default_server;
    listen [::]:443 ssl default_server;
    http2 on;
    server_name @SERVER_NAME@;
    server_tokens off;

    ssl_certificate     @CERT@;
    ssl_certificate_key @KEY@;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_ciphers ECDHE-ECDSA-AES128-GCM-SHA256:ECDHE-RSA-AES128-GCM-SHA256:ECDHE-ECDSA-AES256-GCM-SHA384:ECDHE-RSA-AES256-GCM-SHA384:ECDHE-ECDSA-CHACHA20-POLY1305:ECDHE-RSA-CHACHA20-POLY1305:DHE-RSA-AES128-GCM-SHA256:DHE-RSA-AES256-GCM-SHA384:DHE-RSA-CHACHA20-POLY1305;
    ssl_prefer_server_ciphers off;
    ssl_session_cache shared:nx_tls:10m;
    ssl_session_tickets off;

    client_max_body_size 64m;
    gzip on; gzip_proxied any; gzip_comp_level 5; gzip_min_length 512; gzip_vary on;
    gzip_types text/css application/javascript text/javascript application/json image/svg+xml text/plain application/manifest+json;

    # security headers (repeated in locations that add their own, because nginx would drop them there)
    set $nx_csp "default-src 'self'; script-src 'self' https://www.youtube.com https://s.ytimg.com; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob: https:; media-src 'self' blob: data:; connect-src 'self' data: blob: wss: https:; frame-src 'self' blob: https:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self' https:; frame-ancestors 'self'; report-uri /app/api/csp-report";
    include @SHARE@/packaging/nginx/sec-headers.conf;
    add_header Content-Security-Policy $nx_csp always;

    root @SHARE@/frontend/dist;

    # the single-page app: every page path answers with index.html (never cached, so updates show at once)
    location / {
        try_files $uri /index.html;
        include @SHARE@/packaging/nginx/sec-headers.conf;
        add_header Cache-Control "no-cache" always;
        add_header Content-Security-Policy $nx_csp always;
    }
    # hashed build files: cache for a year
    location ^~ /app/assets/ {
        alias @SHARE@/frontend/dist/assets/;
        expires 1y;
        include @SHARE@/packaging/nginx/sec-headers.conf;
        add_header Cache-Control "public, immutable" always;
        access_log off;
        gzip_static on;
    }
    location ^~ /app/icons/ {
        alias @SHARE@/frontend/dist/icons/;
        expires 7d;
        include @SHARE@/packaging/nginx/sec-headers.conf;
        add_header Content-Security-Policy "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox" always;
        access_log off;
    }
    location = /app/favicon.svg { alias @SHARE@/frontend/dist/favicon.svg; expires 1d; include @SHARE@/packaging/nginx/sec-headers.conf; }
    location = /app/app.webmanifest { alias @SHARE@/frontend/dist/app.webmanifest; default_type application/manifest+json; include @SHARE@/packaging/nginx/sec-headers.conf; }
    location = /app/gw.html {
        alias @SHARE@/frontend/dist/gw.html;
        include @SHARE@/packaging/nginx/sec-headers.conf;
        add_header Cache-Control "no-cache" always;
        add_header Content-Security-Policy "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; worker-src blob:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'" always;
    }
    location = /app { return 301 /; }

    # sign-in, password and console unlock: 10 a minute per address
    location ~ ^/app/(auth/(login|password|callback)|api/console/unlock) {
        limit_req zone=nx_auth burst=5 nodelay;
        rewrite ^/app/(.*)$ /$1 break;
        proxy_pass http://127.0.0.1:8200;
        include @SHARE@/packaging/nginx/proxy-headers.conf;
    }
    # your own additions, for example the update server (tools/repo)
    include /etc/nexus-grid/nginx.d/*.conf;
    # the API
    location ^~ /app/ {
        rewrite ^/app/(.*)$ /$1 break;
        proxy_pass http://127.0.0.1:8200;
        proxy_read_timeout 120s;
        include @SHARE@/packaging/nginx/proxy-headers.conf;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $nx_conn;
    }
    # calls from the browser: backend/app/phone.py decides who may open the line, nexus-phone.service checks every call
    location = /_phone_gate {
        internal;
        proxy_pass http://127.0.0.1:8200/api/phone/gate;
        proxy_pass_request_body off;
        proxy_set_header Content-Length "";
        proxy_set_header Upgrade "";
        proxy_set_header Connection "";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }
    location = /app/pbx/ws {
        auth_request /_phone_gate;
        auth_request_set $phone_line $upstream_http_x_phone_line;
        auth_request_set $phone_may $upstream_http_x_phone_may;
        proxy_pass http://127.0.0.1:8210/ws;
        proxy_set_header X-Phone-Line $phone_line;
        proxy_set_header X-Phone-May $phone_may;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header Cookie "";
        proxy_set_header Origin "";
        proxy_read_timeout 1h;
    }
    # public forms (joiners and leavers links): rate limited, no sign-in
    location ^~ /portal/join/ {
        limit_req zone=nx_public burst=10 nodelay;
        proxy_pass http://127.0.0.1:8200;
        include @SHARE@/packaging/nginx/proxy-headers.conf;
        client_max_body_size 8m;
    }
    location ^~ /portal/onboard {
        limit_req zone=nx_auth burst=10 nodelay;
        proxy_pass http://127.0.0.1:8200;
        include @SHARE@/packaging/nginx/proxy-headers.conf;
        client_max_body_size 8m;
    }

    # the gate helper services ask before answering (signed-in + allowed), see backend /api/gate
    location = /_app_gate {
        internal;
        proxy_pass http://127.0.0.1:8200/api/gate;
        proxy_pass_request_body off;
        proxy_set_header Content-Length "";
        proxy_set_header X-Original-URI $request_uri;
        proxy_set_header Cookie $http_cookie;
    }

    location = /logout { return 302 /app/auth/logout-get; }
    location = /login  { return 302 /signin$is_args$args; }

    # @MODULE_PROXIES@ — per-module reverse proxies are added here by nexus-setup in a later release
}
