# Use a lightweight Python base image
FROM python:3.10-slim

# Set the working directory inside the container
WORKDIR /app

# Copy the requirements file first to leverage Docker cache
COPY requirements.txt .

# Install dependencies (ignoring cache to save space)
RUN pip install --no-cache-dir -r requirements.txt

# Copy your entire 6G project into the container
COPY . .

# Expose the port the FastAPI server runs on
EXPOSE 8000

# Command to run the server
CMD ["python", "server/app.py"]
#replace the link after opening in browser with http://localhost:8000/docs