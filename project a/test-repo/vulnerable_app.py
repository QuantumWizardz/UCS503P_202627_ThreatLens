# Sample vulnerable code for testing Semgrep pattern detection and deduplication
import sqlite3
import os

def search_user(username):
    conn = sqlite3.connect("database.db")
    cursor = conn.cursor()
    # SQL injection vulnerability via string formatting:
    query = f"SELECT * FROM users WHERE username = '{username}'"
    cursor.execute(query)
    return cursor.fetchall()

def run_command(cmd):
    # Command injection vulnerability:
    os.system("echo " + cmd)
