const API_BASE = '';

class MusicApp {
    constructor() {
        this.songs = [];
        this.playlists = [];
        this.favorites = [];
        this.ratings = [];
        this.currentSong = null;
        this.playQueue = [];
        this.currentIndex = 0;
        this.isPlaying = false;
        this.isShuffle = false;
        this.loopMode = 'none';
        this.audioContext = null;
        this.analyser = null;
        this.source = null;
        this.init();
    }

    async init() {
        this.audioPlayer = document.getElementById('audioPlayer');
        this.setupAudioContext();
        this.setupEventListeners();
        await this.loadData();
        this.renderSongs();
        this.renderPlaylists();
        this.renderStats();
        this.setupVisualizer();
    }

    setupAudioContext() {
        try {
            this.audioContext = new (window.AudioContext || window.webkitAudioContext)();
            this.analyser = this.audioContext.createAnalyser();
            this.analyser.fftSize = 256;
            this.source = this.audioContext.createMediaElementSource(this.audioPlayer);
            this.source.connect(this.analyser);
            this.analyser.connect(this.audioContext.destination);
            this.visualizerEnabled = true;
        } catch (e) {
            console.log('Audio context not supported or CORS error:', e);
            this.visualizerEnabled = false;
        }
    }

    setupVisualizer() {
        const canvas = document.getElementById('visualizer');
        const ctx = canvas.getContext('2d');
        const bufferLength = 128;
        const dataArray = new Uint8Array(bufferLength);
        const staticBars = new Array(bufferLength).fill(0).map(() => Math.random() * 0.5 + 0.1);

        const draw = () => {
            requestAnimationFrame(draw);
            
            let useFallback = !this.visualizerEnabled;
            
            if (this.visualizerEnabled && this.analyser && this.isPlaying) {
                try {
                    this.analyser.getByteFrequencyData(dataArray);
                } catch (e) {
                    useFallback = true;
                    console.log('Visualizer CORS error, using fallback:', e);
                }
            }
            
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            
            const barWidth = (canvas.width / bufferLength) * 2.5;
            let x = 0;
            
            for (let i = 0; i < bufferLength; i++) {
                let barHeight;
                
                if (useFallback) {
                    if (this.isPlaying) {
                        staticBars[i] = Math.min(1, staticBars[i] + (Math.random() - 0.45) * 0.1);
                        barHeight = staticBars[i] * canvas.height * 0.8;
                    } else {
                        barHeight = staticBars[i] * canvas.height * 0.1;
                    }
                } else {
                    barHeight = this.isPlaying ? (dataArray[i] / 255) * canvas.height : Math.random() * 10;
                }
                
                const gradient = ctx.createLinearGradient(0, canvas.height, 0, 0);
                gradient.addColorStop(0, '#e94560');
                gradient.addColorStop(1, '#ff6b6b');
                
                ctx.fillStyle = gradient;
                ctx.fillRect(x, canvas.height - barHeight, barWidth - 2, barHeight);
                
                x += barWidth;
            }
            
            if (useFallback) {
                ctx.fillStyle = 'rgba(255, 255, 255, 0.7)';
                ctx.font = '10px sans-serif';
                ctx.textAlign = 'center';
                ctx.fillText('频谱不可用 (CORS限制)', canvas.width / 2, 15);
            }
        };
        
        draw();
    }

    setupEventListeners() {
        document.querySelectorAll('.nav-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
                e.target.classList.add('active');
                const view = e.target.dataset.view;
                document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
                document.getElementById(`view-${view}`).classList.add('active');
                if (view === 'favorites') this.renderFavorites();
                if (view === 'recommendations') this.renderRecommendations();
                if (view === 'stats') this.renderStats();
            });
        });

        document.getElementById('addSongBtn').addEventListener('click', () => this.openSongModal());
        document.getElementById('importCsvBtn').addEventListener('click', () => this.openCsvModal());
        document.getElementById('createPlaylistBtn').addEventListener('click', () => this.openPlaylistModal());

        document.querySelectorAll('.close-btn, .close-modal').forEach(btn => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('.modal').forEach(m => m.classList.remove('active'));
            });
        });

        document.getElementById('songForm').addEventListener('submit', (e) => {
            e.preventDefault();
            this.saveSong();
        });

        document.getElementById('playlistForm').addEventListener('submit', (e) => {
            e.preventDefault();
            this.savePlaylist();
        });

        document.getElementById('importCsvSubmit').addEventListener('click', () => this.importCsv());

        document.getElementById('searchSongs').addEventListener('input', (e) => {
            this.renderSongs(e.target.value);
        });

        this.audioPlayer.addEventListener('timeupdate', () => this.updateProgress());
        this.audioPlayer.addEventListener('ended', () => this.handleSongEnd());
        this.audioPlayer.addEventListener('loadedmetadata', () => this.updateDuration());

        document.querySelector('.progress-bar').addEventListener('click', (e) => {
            const rect = e.target.getBoundingClientRect();
            const percent = (e.clientX - rect.left) / rect.width;
            this.audioPlayer.currentTime = percent * this.audioPlayer.duration;
        });

        document.getElementById('playBtn').addEventListener('click', () => this.togglePlay());
        document.getElementById('prevBtn').addEventListener('click', () => this.playPrev());
        document.getElementById('nextBtn').addEventListener('click', () => this.playNext());
        document.getElementById('shuffleBtn').addEventListener('click', () => this.toggleShuffle());
        document.getElementById('loopBtn').addEventListener('click', () => this.toggleLoop());
        document.getElementById('volumeSlider').addEventListener('input', (e) => {
            this.audioPlayer.volume = e.target.value;
        });

        document.getElementById('favoriteBtn').addEventListener('click', () => {
            if (this.currentSong) this.toggleFavorite(this.currentSong.id);
        });

        document.querySelectorAll('#playerRating span').forEach(star => {
            star.addEventListener('click', (e) => {
                if (this.currentSong) this.rateSong(this.currentSong.id, parseInt(e.target.dataset.rating));
            });
        });

        document.getElementById('deletePlaylistBtn').addEventListener('click', () => this.deleteCurrentPlaylist());
        document.getElementById('editPlaylistBtn').addEventListener('click', () => this.editCurrentPlaylist());
    }

    async loadData() {
        const [songs, playlists, favorites, ratings] = await Promise.all([
            this.api('/api/songs'),
            this.api('/api/playlists'),
            this.api('/api/favorites'),
            this.api('/api/ratings')
        ]);
        this.songs = songs || [];
        this.playlists = playlists || [];
        this.favorites = favorites || [];
        this.ratings = ratings || [];
    }

    async api(url, method = 'GET', data = null) {
        const options = { method };
        if (data) {
            options.headers = { 'Content-Type': 'application/json' };
            options.body = JSON.stringify(data);
        }
        const res = await fetch(API_BASE + url, options);
        return res.json();
    }

    renderSongs(search = '') {
        const container = document.getElementById('songsList');
        const filtered = this.songs.filter(s => 
            s.title.toLowerCase().includes(search.toLowerCase()) ||
            s.artist.toLowerCase().includes(search.toLowerCase())
        );
        
        container.innerHTML = filtered.map(song => this.createSongCard(song)).join('');
        
        container.querySelectorAll('.song-card').forEach(card => {
            const id = card.dataset.id;
            card.querySelector('.play-song').addEventListener('click', (e) => {
                e.stopPropagation();
                this.playSong(id);
            });
            card.querySelector('.favorite-song').addEventListener('click', (e) => {
                e.stopPropagation();
                this.toggleFavorite(id);
            });
            card.querySelector('.edit-song').addEventListener('click', (e) => {
                e.stopPropagation();
                this.openSongModal(id);
            });
            card.querySelector('.delete-song').addEventListener('click', (e) => {
                e.stopPropagation();
                this.deleteSong(id);
            });
            card.addEventListener('click', () => this.playSong(id));
        });
    }

    createSongCard(song) {
        const isFavorite = this.favorites.some(f => f.song_id === song.id && f.user_id === 'default');
        return `
            <div class="song-card" data-id="${song.id}">
                <img src="${song.cover_url || ''}" alt="${song.title}" class="song-cover" onerror="this.style.display='none'">
                <div class="song-info">
                    <h4>${song.title}</h4>
                    <p>${song.artist}</p>
                </div>
                <div class="song-card-actions">
                    <button class="icon-btn play-song">▶</button>
                    <button class="icon-btn favorite-song ${isFavorite ? 'active' : ''}">${isFavorite ? '❤️' : '♡'}</button>
                    <button class="icon-btn edit-song">✏️</button>
                    <button class="icon-btn delete-song">🗑️</button>
                </div>
            </div>
        `;
    }

    renderFavorites() {
        const container = document.getElementById('favoritesList');
        const favSongIds = this.favorites.filter(f => f.user_id === 'default').map(f => f.song_id);
        const favSongs = this.songs.filter(s => favSongIds.includes(s.id));
        container.innerHTML = favSongs.map(song => this.createSongCard(song)).join('');
        
        container.querySelectorAll('.song-card').forEach(card => {
            const id = card.dataset.id;
            card.querySelector('.play-song').addEventListener('click', (e) => {
                e.stopPropagation();
                this.playSong(id);
            });
            card.querySelector('.favorite-song').addEventListener('click', (e) => {
                e.stopPropagation();
                this.toggleFavorite(id);
            });
        });
    }

    async renderRecommendations() {
        const container = document.getElementById('recommendationsList');
        const recs = await this.api('/api/recommendations');
        container.innerHTML = (recs || []).map(song => this.createSongCard(song)).join('');
        
        container.querySelectorAll('.song-card').forEach(card => {
            const id = card.dataset.id;
            card.addEventListener('click', () => this.playSong(id));
        });
    }

    renderPlaylists() {
        const container = document.getElementById('playlistsList');
        container.innerHTML = this.playlists.map(pl => `
            <div class="playlist-card" data-id="${pl.id}">
                <h3>${pl.name}</h3>
                <p>${pl.description || '暂无描述'}</p>
                <p>${pl.songs?.length || 0} 首歌曲</p>
            </div>
        `).join('');
        
        container.querySelectorAll('.playlist-card').forEach(card => {
            card.addEventListener('click', () => this.openPlaylistDetail(card.dataset.id));
        });
    }

    async renderStats() {
        const stats = await this.api('/api/stats');
        
        document.getElementById('mostPlayedList').innerHTML = (stats.most_played || []).slice(0, 5).map(s => this.createMiniSong(s)).join('');
        document.getElementById('highestRatedList').innerHTML = (stats.highest_rated || []).slice(0, 5).map(s => this.createMiniSong(s)).join('');
        document.getElementById('recentList').innerHTML = (stats.recent || []).slice(0, 5).map(s => this.createMiniSong(s)).join('');
        
        this.drawPieChart(stats.genres || []);
        
        document.querySelectorAll('.mini-song').forEach(el => {
            el.addEventListener('click', () => this.playSong(el.dataset.id));
        });
    }

    createMiniSong(song) {
        return `
            <div class="mini-song" data-id="${song.id}">
                <img src="${song.cover_url || ''}" alt="${song.title}" class="mini-song-cover" onerror="this.style.display='none'">
                <div class="mini-song-info">
                    <h5>${song.title}</h5>
                    <p>${song.artist}</p>
                </div>
            </div>
        `;
    }

    drawPieChart(genres) {
        const canvas = document.getElementById('genreChart');
        const ctx = canvas.getContext('2d');
        const total = genres.reduce((sum, g) => sum + g.value, 0);
        
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        
        if (total === 0) {
            ctx.fillStyle = '#a0a0a0';
            ctx.textAlign = 'center';
            ctx.fillText('暂无数据', canvas.width / 2, canvas.height / 2);
            return;
        }
        
        const colors = ['#e94560', '#ff6b6b', '#feca57', '#48dbfb', '#1dd1a1', '#5f27cd', '#ff9ff3', '#54a0ff'];
        let currentAngle = -Math.PI / 2;
        const centerX = canvas.width / 2;
        const centerY = canvas.height / 2;
        const radius = Math.min(centerX, centerY) - 20;
        
        genres.forEach((genre, i) => {
            const sliceAngle = (genre.value / total) * 2 * Math.PI;
            
            ctx.beginPath();
            ctx.moveTo(centerX, centerY);
            ctx.arc(centerX, centerY, radius, currentAngle, currentAngle + sliceAngle);
            ctx.closePath();
            ctx.fillStyle = colors[i % colors.length];
            ctx.fill();
            
            const midAngle = currentAngle + sliceAngle / 2;
            const labelX = centerX + Math.cos(midAngle) * (radius * 0.7);
            const labelY = centerY + Math.sin(midAngle) * (radius * 0.7);
            
            ctx.fillStyle = 'white';
            ctx.font = '10px sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText(genre.name, labelX, labelY - 5);
            ctx.fillText(Math.round(genre.value / total * 100) + '%', labelX, labelY + 10);
            
            currentAngle += sliceAngle;
        });
    }

    async playSong(id) {
        const song = this.songs.find(s => s.id === id);
        if (!song) return;
        
        this.currentSong = song;
        this.playQueue = [...this.songs];
        this.currentIndex = this.playQueue.findIndex(s => s.id === id);
        
        this.audioPlayer.src = song.audio_url;
        if (this.audioContext && this.audioContext.state === 'suspended') {
            this.audioContext.resume();
        }
        
        await this.audioPlayer.play();
        this.isPlaying = true;
        document.getElementById('playBtn').textContent = '⏸';
        
        document.getElementById('playerTitle').textContent = song.title;
        document.getElementById('playerArtist').textContent = song.artist;
        document.getElementById('playerCover').src = song.cover_url || '';
        
        await this.api('/api/play-history', 'POST', { song_id: id, user_id: 'default' });
        this.updateFavoriteButton();
        this.updateRatingStars();
    }

    togglePlay() {
        if (!this.currentSong) return;
        if (this.isPlaying) {
            this.audioPlayer.pause();
            document.getElementById('playBtn').textContent = '▶';
        } else {
            this.audioPlayer.play();
            document.getElementById('playBtn').textContent = '⏸';
        }
        this.isPlaying = !this.isPlaying;
    }

    playPrev() {
        if (this.playQueue.length === 0) return;
        this.currentIndex = (this.currentIndex - 1 + this.playQueue.length) % this.playQueue.length;
        this.playSong(this.playQueue[this.currentIndex].id);
    }

    playNext() {
        if (this.playQueue.length === 0) return;
        if (this.isShuffle) {
            this.currentIndex = Math.floor(Math.random() * this.playQueue.length);
        } else {
            this.currentIndex = (this.currentIndex + 1) % this.playQueue.length;
        }
        this.playSong(this.playQueue[this.currentIndex].id);
    }

    handleSongEnd() {
        if (this.loopMode === 'one') {
            this.audioPlayer.currentTime = 0;
            this.audioPlayer.play();
        } else if (this.loopMode === 'all' || this.currentIndex < this.playQueue.length - 1) {
            this.playNext();
        } else {
            this.isPlaying = false;
            document.getElementById('playBtn').textContent = '▶';
        }
    }

    toggleShuffle() {
        this.isShuffle = !this.isShuffle;
        document.getElementById('shuffleBtn').classList.toggle('active', this.isShuffle);
    }

    toggleLoop() {
        const modes = ['none', 'all', 'one'];
        const icons = ['🔁', '🔁', '🔂'];
        const idx = modes.indexOf(this.loopMode);
        this.loopMode = modes[(idx + 1) % modes.length];
        document.getElementById('loopBtn').textContent = icons[(idx + 1) % modes.length];
        document.getElementById('loopBtn').classList.toggle('active', this.loopMode !== 'none');
    }

    updateProgress() {
        const percent = (this.audioPlayer.currentTime / this.audioPlayer.duration) * 100;
        document.getElementById('progressFill').style.width = percent + '%';
        document.getElementById('currentTime').textContent = this.formatTime(this.audioPlayer.currentTime);
    }

    updateDuration() {
        document.getElementById('duration').textContent = this.formatTime(this.audioPlayer.duration);
    }

    formatTime(seconds) {
        if (isNaN(seconds)) return '0:00';
        const mins = Math.floor(seconds / 60);
        const secs = Math.floor(seconds % 60);
        return `${mins}:${secs.toString().padStart(2, '0')}`;
    }

    async toggleFavorite(songId) {
        const res = await this.api('/api/favorites', 'POST', { song_id: songId, user_id: 'default' });
        this.favorites = await this.api('/api/favorites');
        this.renderSongs();
        this.updateFavoriteButton();
    }

    updateFavoriteButton() {
        if (!this.currentSong) return;
        const isFav = this.favorites.some(f => f.song_id === this.currentSong.id && f.user_id === 'default');
        document.getElementById('favoriteBtn').textContent = isFav ? '❤️' : '♡';
        document.getElementById('favoriteBtn').classList.toggle('active', isFav);
    }

    async rateSong(songId, rating) {
        await this.api('/api/ratings', 'POST', { song_id: songId, user_id: 'default', rating });
        this.ratings = await this.api('/api/ratings');
        this.updateRatingStars();
    }

    updateRatingStars() {
        if (!this.currentSong) return;
        const rating = this.ratings.find(r => r.song_id === this.currentSong.id && r.user_id === 'default')?.rating || 0;
        document.querySelectorAll('#playerRating span').forEach(star => {
            star.classList.toggle('active', parseInt(star.dataset.rating) <= rating);
        });
    }

    openSongModal(id = null) {
        const modal = document.getElementById('songModal');
        const form = document.getElementById('songForm');
        form.reset();
        
        if (id) {
            const song = this.songs.find(s => s.id === id);
            document.getElementById('songId').value = song.id;
            document.getElementById('songTitle').value = song.title;
            document.getElementById('songArtist').value = song.artist;
            document.getElementById('songAlbum').value = song.album || '';
            document.getElementById('songDuration').value = song.duration || '';
            document.getElementById('songGenre').value = song.genre || '';
            document.getElementById('songYear').value = song.year || '';
            document.getElementById('songCoverUrl').value = song.cover_url || '';
            document.getElementById('songAudioUrl').value = song.audio_url;
            document.getElementById('songModalTitle').textContent = '编辑歌曲';
        } else {
            document.getElementById('songId').value = '';
            document.getElementById('songModalTitle').textContent = '添加歌曲';
        }
        
        modal.classList.add('active');
    }

    async saveSong() {
        const id = document.getElementById('songId').value;
        const song = {
            title: document.getElementById('songTitle').value,
            artist: document.getElementById('songArtist').value,
            album: document.getElementById('songAlbum').value,
            duration: parseInt(document.getElementById('songDuration').value) || 0,
            genre: document.getElementById('songGenre').value,
            year: parseInt(document.getElementById('songYear').value) || null,
            cover_url: document.getElementById('songCoverUrl').value,
            audio_url: document.getElementById('songAudioUrl').value
        };
        
        if (id) {
            await this.api(`/api/songs/${id}`, 'PUT', song);
        } else {
            await this.api('/api/songs', 'POST', song);
        }
        
        await this.loadData();
        this.renderSongs();
        document.getElementById('songModal').classList.remove('active');
    }

    async deleteSong(id) {
        if (!confirm('确定删除这首歌？')) return;
        await this.api(`/api/songs/${id}`, 'DELETE');
        await this.loadData();
        this.renderSongs();
    }

    openCsvModal() {
        document.getElementById('csvModal').classList.add('active');
    }

    async importCsv() {
        const csv = document.getElementById('csvContent').value;
        if (!csv) return;
        
        await this.api('/api/songs/import', 'POST', { csv });
        await this.loadData();
        this.renderSongs();
        document.getElementById('csvModal').classList.remove('active');
        document.getElementById('csvContent').value = '';
    }

    openPlaylistModal(id = null) {
        const modal = document.getElementById('playlistModal');
        const form = document.getElementById('playlistForm');
        form.reset();
        
        if (id) {
            const playlist = this.playlists.find(p => p.id === id);
            document.getElementById('playlistId').value = playlist.id;
            document.getElementById('playlistName').value = playlist.name;
            document.getElementById('playlistDesc').value = playlist.description || '';
            document.getElementById('playlistModalTitle').textContent = '编辑播放列表';
        } else {
            document.getElementById('playlistId').value = '';
            document.getElementById('playlistModalTitle').textContent = '创建播放列表';
        }
        
        modal.classList.add('active');
    }

    async savePlaylist() {
        const id = document.getElementById('playlistId').value;
        const playlist = {
            name: document.getElementById('playlistName').value,
            description: document.getElementById('playlistDesc').value,
            songs: []
        };
        
        if (id) {
            const existing = this.playlists.find(p => p.id === id);
            playlist.songs = existing.songs || [];
            await this.api(`/api/playlists/${id}`, 'PUT', playlist);
        } else {
            await this.api('/api/playlists', 'POST', playlist);
        }
        
        await this.loadData();
        this.renderPlaylists();
        document.getElementById('playlistModal').classList.remove('active');
    }

    openPlaylistDetail(id) {
        this.currentPlaylist = this.playlists.find(p => p.id === id);
        document.getElementById('detailPlaylistName').textContent = this.currentPlaylist.name;
        document.getElementById('detailPlaylistDesc').textContent = this.currentPlaylist.description || '';
        
        const playlistSongs = this.songs.filter(s => this.currentPlaylist.songs?.includes(s.id));
        document.getElementById('playlistSongs').innerHTML = playlistSongs.map(s => `
            <div class="playlist-song-item">
                <div class="song-info">
                    <img src="${s.cover_url || ''}" class="mini-song-cover" onerror="this.style.display='none'">
                    <div>
                        <h5>${s.title}</h5>
                        <p>${s.artist}</p>
                    </div>
                </div>
                <button class="icon-btn remove-from-playlist" data-id="${s.id}">✕</button>
            </div>
        `).join('');
        
        document.querySelectorAll('.remove-from-playlist').forEach(btn => {
            btn.addEventListener('click', () => this.removeSongFromPlaylist(btn.dataset.id));
        });
        
        const availableSongs = this.songs.filter(s => !this.currentPlaylist.songs?.includes(s.id));
        document.getElementById('availableSongs').innerHTML = availableSongs.map(s => this.createMiniSong(s)).join('');
        
        document.querySelectorAll('#availableSongs .mini-song').forEach(el => {
            el.addEventListener('click', () => this.addSongToPlaylist(el.dataset.id));
        });
        
        document.getElementById('playlistDetailModal').classList.add('active');
    }

    async addSongToPlaylist(songId) {
        if (!this.currentPlaylist.songs) this.currentPlaylist.songs = [];
        this.currentPlaylist.songs.push(songId);
        await this.api(`/api/playlists/${this.currentPlaylist.id}`, 'PUT', this.currentPlaylist);
        await this.loadData();
        this.openPlaylistDetail(this.currentPlaylist.id);
    }

    async removeSongFromPlaylist(songId) {
        this.currentPlaylist.songs = this.currentPlaylist.songs.filter(id => id !== songId);
        await this.api(`/api/playlists/${this.currentPlaylist.id}`, 'PUT', this.currentPlaylist);
        await this.loadData();
        this.openPlaylistDetail(this.currentPlaylist.id);
    }

    editCurrentPlaylist() {
        document.getElementById('playlistDetailModal').classList.remove('active');
        this.openPlaylistModal(this.currentPlaylist.id);
    }

    async deleteCurrentPlaylist() {
        if (!confirm('确定删除这个播放列表？')) return;
        await this.api(`/api/playlists/${this.currentPlaylist.id}`, 'DELETE');
        await this.loadData();
        this.renderPlaylists();
        document.getElementById('playlistDetailModal').classList.remove('active');
    }
}

const app = new MusicApp();
