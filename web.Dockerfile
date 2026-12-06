FROM nginx:alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY index.html admin.html calendar.html planning.html starter.html starter.css styles.css manifest.json sw.js icon-192.png icon-512.png /usr/share/nginx/html/
