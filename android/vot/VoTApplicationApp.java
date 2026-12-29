package dev.cobalt.app;

import android.media.MediaPlayer;
import java.io.*;
import java.net.*;
import java.util.*;
import java.util.concurrent.*;
import static java.nio.charset.StandardCharsets.UTF_8;

// Only accept YouTube TV requests on loopback. Never accept arbitrary upstreams.
public class VoTApplicationApp extends CobaltApplication implements Runnable {
    private static final String ORIGIN = "https://www.youtube.com";
    private static final String HOST = "127.0.0.1:39761";
    private MediaPlayer player;
    private String session;
    private long touched;

    @Override public void onCreate() {
        super.onCreate();
        new Thread(this, "VoT").start();
    }

    public void run() {
        ThreadPoolExecutor pool = new ThreadPoolExecutor(3,3,0,TimeUnit.SECONDS,new ArrayBlockingQueue<>(6));
        try (ServerSocket server = new ServerSocket(39761, 8, InetAddress.getByName("127.0.0.1"))) {
            server.setSoTimeout(2000);
            while (true) {
                try {
                    final Socket s = server.accept();
                    try {
                        pool.execute(new Runnable() {
                            public void run() {
                                try (Socket client = s) {
                                    client.setSoTimeout(4000);
                                    request(client);
                                } catch (Exception e) { log(e); }
                            }
                        });
                    } catch (RejectedExecutionException e) { s.close(); }
                } catch (SocketTimeoutException ignored) {}
                synchronized (this) {
                    if (player != null && android.os.SystemClock.elapsedRealtime()-touched > 7000) release();
                }
            }
        } catch (IOException e) { log(e); }
    }

    private static void log(Exception e) {
        android.util.Log.w("TTVoT", e.getClass().getSimpleName());
    }

    private static byte[] read(InputStream in, int max) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        int n;
        while ((n = in.read(buf)) != -1) {
            if (bytes.size()+n > max) throw new IOException();
            bytes.write(buf,0,n);
        }
        return bytes.toByteArray();
    }

    private void request(Socket socket) throws Exception {
        DataInputStream in = new DataInputStream(new BufferedInputStream(socket.getInputStream()));
        StringBuilder head = new StringBuilder();
        while (head.length()<16384) {
            head.append((char)in.readUnsignedByte());
            int n = head.length();
            if (n>=4 && head.substring(n-4).equals("\r\n\r\n")) break;
        }
        String[] lines = head.toString().split("\r\n");
        String[] first = lines[0].split(" ");
        String path = first[1];
        Map<String,String> headers = new TreeMap<>(String.CASE_INSENSITIVE_ORDER);
        for (int i=1;i<lines.length;i++) {
            int k = lines[i].indexOf(':');
            if (k>0) headers.put(lines[i].substring(0,k), lines[i].substring(k+1).trim());
        }
        if (!HOST.equals(headers.get("Host")) || !ORIGIN.equals(headers.get("Origin"))) return;
        OutputStream out = socket.getOutputStream();
        byte[] result = new byte[0];
        String status = "200 OK";
        if ("POST".equals(first[0])) {
            int length = Integer.parseInt(headers.get("Content-Length"));
            if (length<0 || length>65536) return;
            byte[] body = new byte[length];
            in.readFully(body);
            try {
                if (path.equals("/version")) {
                    result = "tt-vot/1".getBytes(UTF_8);
                } else if (path.equals("/session/create") || path.equals("/video-translation/translate")) {
                    HttpURLConnection c = (HttpURLConnection)new URL("https://vot-worker.vtrans.eu.cc"+path).openConnection();
                    try {
                        c.setInstanceFollowRedirects(false);
                        c.setConnectTimeout(8000);
                        c.setReadTimeout(18000);
                        c.setDoOutput(true);
                        c.setRequestProperty("Content-Type","application/x-protobuf");
                        c.setRequestProperty("X-VOT-Headers",headers.get("X-VOT-Headers"));
                        try (OutputStream post = c.getOutputStream()) { post.write(body); }
                        if (c.getResponseCode()!=200) throw new IOException();
                        try (InputStream response = c.getInputStream()) { result = read(response,1048576); }
                    } finally { c.disconnect(); }
                } else if (path.equals("/audio")) {
                    result = audio(new String(body,UTF_8)).getBytes(UTF_8);
                } else return;
            } catch (Exception e) { log(e); status = "502 Bad Gateway"; }
        } else if (!"OPTIONS".equals(first[0])) return;
        out.write(("HTTP/1.1 "+status+"\r\nConnection: close\r\nAccess-Control-Allow-Origin: "+ORIGIN+
            "\r\nAccess-Control-Allow-Methods: POST\r\nAccess-Control-Allow-Headers: Content-Type, X-VOT-Headers"+
            "\r\nAccess-Control-Allow-Private-Network: true\r\nContent-Type: application/octet-stream\r\nContent-Length: "+result.length+"\r\n\r\n").getBytes(UTF_8));
        out.write(result);
    }

    private void release() {
        if (player!=null) player.release();
        player=null;
        session=null;
    }

    private synchronized String audio(String body) throws Exception {
        String[] args = body.split("\n", 3);
        if ("load".equals(args[0])) {
            URI uri = new URI(args[2]);
            if (!"https".equals(uri.getScheme()) || !"vtrans.s3-private.mds.yandex.net".equals(uri.getRawAuthority())
                || !uri.normalize().getPath().startsWith("/tts/prod/")) throw new IOException();
            release();
            player = new MediaPlayer();
            player.setDataSource(uri.toString());
            player.prepare();
            session = args[1];
        } else if (!args[1].equals(session)) return "stale";
        else if ("stop".equals(args[0])) release();
        else {
            String[] state = args[2].split(",");
            int ms = Integer.parseInt(state[0]);
            boolean play = "1".equals(state[1]);
            float gain = Float.parseFloat(state[2]);
            float rate = Float.parseFloat(state[3]);
            if (Math.abs(player.getCurrentPosition()-ms)>400) player.seekTo(ms);
            player.setVolume(gain,gain);
            if (play) {
                if (player.getPlaybackParams().getSpeed()!=rate)
                    player.setPlaybackParams(player.getPlaybackParams().setSpeed(rate));
                if (!player.isPlaying()) player.start();
            } else if (player.isPlaying()) player.pause();
        }
        touched=android.os.SystemClock.elapsedRealtime();
        return "ok";
    }
}
