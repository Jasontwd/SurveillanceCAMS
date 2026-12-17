FROM python:3.12-slim
WORKDIR /app
COPY visitor_counter.py .
ENV TZ=Pacific/Auckland
EXPOSE 8095
CMD ["python3", "/app/visitor_counter.py", "/data/config.json"]
