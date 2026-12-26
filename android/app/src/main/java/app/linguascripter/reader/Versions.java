package app.linguascripter.reader;

final class Versions {
    static boolean newer(String next, String current) {
        String[] a = next.split("\\."), b = current.split("\\.");
        for (int i = 0; i < 3; i++) {
            int x = i < a.length ? Integer.parseInt(a[i]) : 0;
            int y = i < b.length ? Integer.parseInt(b[i]) : 0;
            if (x != y) return x > y;
        }
        return false;
    }
}
