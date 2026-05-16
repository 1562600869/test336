#!/usr/bin/env python3
import json
import os
import csv
import io
import threading
import time
from http.server import HTTPServer, SimpleHTTPRequestHandler
from urllib.parse import parse_qs, urlparse
from datetime import datetime

DATA_DIR = 'data'
SONGS_FILE = os.path.join(DATA_DIR, 'songs.json')
PLAYLISTS_FILE = os.path.join(DATA_DIR, 'playlists.json')
RATINGS_FILE = os.path.join(DATA_DIR, 'ratings.json')
FAVORITES_FILE = os.path.join(DATA_DIR, 'favorites.json')
PLAY_HISTORY_FILE = os.path.join(DATA_DIR, 'play_history.json')

user_similarity_cache = {}
similar_users_cache = {}
cache_lock = threading.Lock()

def init_data():
    if not os.path.exists(DATA_DIR):
        os.makedirs(DATA_DIR)
    for f in [SONGS_FILE, PLAYLISTS_FILE, RATINGS_FILE, FAVORITES_FILE, PLAY_HISTORY_FILE]:
        if not os.path.exists(f):
            with open(f, 'w', encoding='utf-8') as fp:
                json.dump([], fp)

def load_json(filepath):
    try:
        with open(filepath, 'r', encoding='utf-8') as fp:
            return json.load(fp)
    except:
        return []

def save_json(filepath, data):
    with open(filepath, 'w', encoding='utf-8') as fp:
        json.dump(data, fp, ensure_ascii=False, indent=2)

def calculate_user_similarity():
    global user_similarity_cache, similar_users_cache
    
    ratings = load_json(RATINGS_FILE)
    
    user_ratings = {}
    for r in ratings:
        user_id = r.get('user_id', 'default')
        if user_id not in user_ratings:
            user_ratings[user_id] = {}
        user_ratings[user_id][r['song_id']] = r['rating']
    
    users = list(user_ratings.keys())
    similarity_matrix = {}
    
    for i, user1 in enumerate(users):
        similarity_matrix[user1] = {}
        for user2 in users:
            if user1 == user2:
                similarity_matrix[user1][user2] = 1.0
                continue
            
            songs1 = set(user_ratings[user1].keys())
            songs2 = set(user_ratings[user2].keys())
            common_songs = songs1.intersection(songs2)
            
            if len(common_songs) == 0:
                similarity_matrix[user1][user2] = 0.0
                continue
            
            sum1 = sum(user_ratings[user1][s] for s in common_songs)
            sum2 = sum(user_ratings[user2][s] for s in common_songs)
            sum1_sq = sum(user_ratings[user1][s] ** 2 for s in common_songs)
            sum2_sq = sum(user_ratings[user2][s] ** 2 for s in common_songs)
            p_sum = sum(user_ratings[user1][s] * user_ratings[user2][s] for s in common_songs)
            
            n = len(common_songs)
            num = p_sum - (sum1 * sum2 / n)
            den = ((sum1_sq - sum1**2 / n) * (sum2_sq - sum2**2 / n)) ** 0.5
            
            similarity_matrix[user1][user2] = num / den if den != 0 else 0.0
    
    similar_users = {}
    for user in users:
        similar = sorted(
            [(u, s) for u, s in similarity_matrix[user].items() if u != user and s > 0],
            key=lambda x: x[1],
            reverse=True
        )
        similar_users[user] = [u for u, s in similar[:10]]
    
    with cache_lock:
        user_similarity_cache = similarity_matrix
        similar_users_cache = similar_users
    
    print(f'[{datetime.now()}] User similarity matrix updated, {len(users)} users')

def background_calculation():
    while True:
        calculate_user_similarity()
        time.sleep(3600)

class MusicHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(200)
        self.end_headers()

    def send_json(self, data, status=200):
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.end_headers()
        self.wfile.write(json.dumps(data, ensure_ascii=False).encode('utf-8'))

    def get_body(self):
        content_length = int(self.headers.get('Content-Length', 0))
        return json.loads(self.rfile.read(content_length).decode('utf-8'))

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path

        if path == '/api/songs':
            songs = load_json(SONGS_FILE)
            self.send_json(songs)
        elif path == '/api/playlists':
            playlists = load_json(PLAYLISTS_FILE)
            self.send_json(playlists)
        elif path == '/api/ratings':
            ratings = load_json(RATINGS_FILE)
            self.send_json(ratings)
        elif path == '/api/favorites':
            favorites = load_json(FAVORITES_FILE)
            self.send_json(favorites)
        elif path == '/api/stats':
            self.get_stats()
        elif path == '/api/recommendations':
            self.get_recommendations()
        elif path == '/api/play-history':
            history = load_json(PLAY_HISTORY_FILE)
            self.send_json(history)
        elif path.startswith('/api/'):
            self.send_json({'error': 'Not found'}, 404)
        else:
            self.serve_static(path)

    def serve_static(self, path):
        if path == '/':
            path = '/index.html'
        
        content_types = {
            '.html': 'text/html',
            '.css': 'text/css',
            '.js': 'application/javascript',
            '.json': 'application/json'
        }
        
        ext = os.path.splitext(path)[1]
        content_type = content_types.get(ext, 'text/plain')
        
        filepath = '.' + path
        if os.path.exists(filepath) and os.path.isfile(filepath):
            with open(filepath, 'r', encoding='utf-8') as f:
                content = f.read()
            self.send_response(200)
            self.send_header('Content-Type', content_type)
            self.end_headers()
            self.wfile.write(content.encode('utf-8'))
        else:
            self.send_response(404)
            self.end_headers()
            self.wfile.write(b'404 Not Found')

    def do_POST(self):
        parsed = urlparse(self.path)
        path = parsed.path

        if path == '/api/songs':
            self.add_song()
        elif path == '/api/songs/import':
            self.import_songs()
        elif path == '/api/playlists':
            self.create_playlist()
        elif path == '/api/ratings':
            self.add_rating()
        elif path == '/api/favorites':
            self.toggle_favorite()
        elif path == '/api/play-history':
            self.add_play_history()
        else:
            self.send_json({'error': 'Not found'}, 404)

    def do_PUT(self):
        parsed = urlparse(self.path)
        path = parsed.path
        parts = path.split('/')

        if len(parts) == 4 and parts[1] == 'api' and parts[2] == 'songs':
            self.update_song(parts[3])
        elif len(parts) == 4 and parts[1] == 'api' and parts[2] == 'playlists':
            self.update_playlist(parts[3])
        else:
            self.send_json({'error': 'Not found'}, 404)

    def do_DELETE(self):
        parsed = urlparse(self.path)
        path = parsed.path
        parts = path.split('/')

        if len(parts) == 4 and parts[1] == 'api' and parts[2] == 'songs':
            self.delete_song(parts[3])
        elif len(parts) == 4 and parts[1] == 'api' and parts[2] == 'playlists':
            self.delete_playlist(parts[3])
        else:
            self.send_json({'error': 'Not found'}, 404)

    def add_song(self):
        song = self.get_body()
        songs = load_json(SONGS_FILE)
        song['id'] = str(len(songs) + 1)
        song['created_at'] = datetime.now().isoformat()
        songs.append(song)
        save_json(SONGS_FILE, songs)
        self.send_json(song)

    def import_songs(self):
        body = self.get_body()
        csv_content = body.get('csv', '')
        songs = load_json(SONGS_FILE)
        start_id = len(songs) + 1
        
        f = io.StringIO(csv_content)
        reader = csv.reader(f)
        headers = next(reader)
        
        header_map = {h.lower(): i for i, h in enumerate(headers)}
        
        imported = 0
        for row in reader:
            if len(row) < 2:
                continue
            
            def get_val(key, default=''):
                idx = header_map.get(key.lower())
                if idx is not None and idx < len(row):
                    return row[idx]
                return default
            
            year_val = get_val('year')
            song = {
                'id': str(start_id + imported),
                'title': get_val('title', ''),
                'artist': get_val('artist', ''),
                'album': get_val('album', ''),
                'duration': int(get_val('duration', 0) or 0),
                'genre': get_val('genre', ''),
                'year': int(year_val) if year_val else None,
                'cover_url': get_val('cover_url', ''),
                'audio_url': get_val('audio_url', ''),
                'created_at': datetime.now().isoformat()
            }
            songs.append(song)
            imported += 1
        
        save_json(SONGS_FILE, songs)
        self.send_json({'imported': imported, 'songs': songs[-imported:] if imported > 0 else []})

    def update_song(self, song_id):
        updated = self.get_body()
        songs = load_json(SONGS_FILE)
        for i, s in enumerate(songs):
            if s['id'] == song_id:
                updated['id'] = song_id
                updated['created_at'] = s.get('created_at', datetime.now().isoformat())
                songs[i] = updated
                save_json(SONGS_FILE, songs)
                self.send_json(updated)
                return
        self.send_json({'error': 'Song not found'}, 404)

    def delete_song(self, song_id):
        songs = load_json(SONGS_FILE)
        songs = [s for s in songs if s['id'] != song_id]
        save_json(SONGS_FILE, songs)
        self.send_json({'success': True})

    def create_playlist(self):
        playlist = self.get_body()
        playlists = load_json(PLAYLISTS_FILE)
        playlist['id'] = str(len(playlists) + 1)
        playlist['songs'] = playlist.get('songs', [])
        playlist['created_at'] = datetime.now().isoformat()
        playlists.append(playlist)
        save_json(PLAYLISTS_FILE, playlists)
        self.send_json(playlist)

    def update_playlist(self, playlist_id):
        updated = self.get_body()
        playlists = load_json(PLAYLISTS_FILE)
        for i, p in enumerate(playlists):
            if p['id'] == playlist_id:
                updated['id'] = playlist_id
                updated['created_at'] = p.get('created_at', datetime.now().isoformat())
                playlists[i] = updated
                save_json(PLAYLISTS_FILE, playlists)
                self.send_json(updated)
                return
        self.send_json({'error': 'Playlist not found'}, 404)

    def delete_playlist(self, playlist_id):
        playlists = load_json(PLAYLISTS_FILE)
        playlists = [p for p in playlists if p['id'] != playlist_id]
        save_json(PLAYLISTS_FILE, playlists)
        self.send_json({'success': True})

    def add_rating(self):
        rating = self.get_body()
        ratings = load_json(RATINGS_FILE)
        ratings = [r for r in ratings if not (r.get('user_id') == rating.get('user_id', 'default') and r['song_id'] == rating['song_id'])]
        rating['user_id'] = rating.get('user_id', 'default')
        rating['created_at'] = datetime.now().isoformat()
        ratings.append(rating)
        save_json(RATINGS_FILE, ratings)
        self.send_json(rating)

    def toggle_favorite(self):
        fav = self.get_body()
        favorites = load_json(FAVORITES_FILE)
        user_id = fav.get('user_id', 'default')
        song_id = fav['song_id']
        
        existing = None
        for i, f in enumerate(favorites):
            if f.get('user_id', 'default') == user_id and f['song_id'] == song_id:
                existing = i
                break
        
        if existing is not None:
            favorites.pop(existing)
            self.send_json({'favorited': False})
        else:
            fav['user_id'] = user_id
            fav['created_at'] = datetime.now().isoformat()
            favorites.append(fav)
            self.send_json({'favorited': True})
        save_json(FAVORITES_FILE, favorites)

    def add_play_history(self):
        history = self.get_body()
        histories = load_json(PLAY_HISTORY_FILE)
        history['user_id'] = history.get('user_id', 'default')
        history['played_at'] = datetime.now().isoformat()
        histories.append(history)
        save_json(PLAY_HISTORY_FILE, histories)
        self.send_json(history)

    def get_stats(self):
        songs = load_json(SONGS_FILE)
        ratings = load_json(RATINGS_FILE)
        history = load_json(PLAY_HISTORY_FILE)
        
        play_counts = {}
        for h in history:
            sid = h['song_id']
            play_counts[sid] = play_counts.get(sid, 0) + 1
        
        most_played = sorted(songs, key=lambda s: play_counts.get(s['id'], 0), reverse=True)[:10]
        
        song_ratings = {}
        for r in ratings:
            sid = r['song_id']
            if sid not in song_ratings:
                song_ratings[sid] = []
            song_ratings[sid].append(r['rating'])
        
        avg_ratings = {}
        for sid, rs in song_ratings.items():
            avg_ratings[sid] = sum(rs) / len(rs)
        
        highest_rated = sorted(songs, key=lambda s: avg_ratings.get(s['id'], 0), reverse=True)[:10]
        
        recent = sorted(songs, key=lambda s: s.get('created_at', ''), reverse=True)[:10]
        
        genres = {}
        for s in songs:
            g = s.get('genre', 'Unknown')
            genres[g] = genres.get(g, 0) + 1
        
        genre_data = [{'name': k, 'value': v} for k, v in genres.items()]
        
        self.send_json({
            'most_played': most_played,
            'highest_rated': highest_rated,
            'recent': recent,
            'genres': genre_data
        })

    def get_recommendations(self):
        songs = load_json(SONGS_FILE)
        ratings = load_json(RATINGS_FILE)
        user_id = 'default'
        
        song_ratings = {}
        for r in ratings:
            sid = r['song_id']
            if sid not in song_ratings:
                song_ratings[sid] = []
            song_ratings[sid].append(r['rating'])
        
        avg_ratings = {}
        for sid, rs in song_ratings.items():
            avg_ratings[sid] = sum(rs) / len(rs)
        
        user_ratings = {r['song_id']: r['rating'] for r in ratings if r.get('user_id', 'default') == user_id}
        
        if not user_ratings:
            top_rated = sorted(songs, key=lambda s: avg_ratings.get(s['id'], 0), reverse=True)[:10]
            self.send_json(top_rated)
            return
        
        with cache_lock:
            similar_users = similar_users_cache.get(user_id, [])
        
        if not similar_users:
            top_rated = sorted(songs, key=lambda s: avg_ratings.get(s['id'], 0), reverse=True)[:10]
            self.send_json(top_rated)
            return
        
        recommended = set()
        for r in ratings:
            if r.get('user_id', 'default') in similar_users and r['rating'] >= 4 and r['song_id'] not in user_ratings:
                recommended.add(r['song_id'])
        
        if not recommended:
            recommended = {s['id'] for s in songs if s['id'] not in user_ratings}
        
        rec_songs = [s for s in songs if s['id'] in recommended]
        rec_songs = sorted(rec_songs, key=lambda s: avg_ratings.get(s['id'], 0), reverse=True)[:10]
        
        self.send_json(rec_songs)

if __name__ == '__main__':
    init_data()
    calculate_user_similarity()
    
    bg_thread = threading.Thread(target=background_calculation, daemon=True)
    bg_thread.start()
    
    server = HTTPServer(('localhost', 8080), MusicHandler)
    print('Server running at http://localhost:8080/')
    print('Background calculation thread started (runs every hour)')
    server.serve_forever()
