/*
 * simple_fs_2026.c: the same specification as Simple_fs.c, written again in 2026.
 *
 * Reads one command per line from stdin, prints the answers on stdout.
 * Differences from the 2017 version:
 * - every directory keeps its children in a hash table that grows and shrinks with
 *   them, so following a path costs O(length of the path) on average instead of a
 *   scan of every sibling at each level (names built on purpose to collide can make
 *   one directory slower, up to its limit of 1024 children);
 * - find collects the matching paths and sorts them once with qsort;
 * - a file's content is one allocation of the exact size;
 * - input is read in blocks of 64 KiB, split into lines and parsed in place.
 */

#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define MAX_NAME 255
#define MAX_DEPTH 255
#define MAX_CHILDREN 1024
#define MAX_PATH (MAX_DEPTH * (MAX_NAME + 1) + 1)

/* ------------------------------------------------------------------------ */
/* Memory                                                                   */

static void *xmalloc(size_t size)
{
    void *p = malloc(size ? size : 1);
    if (!p) {
        fputs("simple_fs: out of memory\n", stderr);
        exit(1);
    }
    return p;
}

static void *xrealloc(void *old, size_t size)
{
    void *p = realloc(old, size ? size : 1);
    if (!p) {
        fputs("simple_fs: out of memory\n", stderr);
        exit(1);
    }
    return p;
}

/* ------------------------------------------------------------------------ */
/* Tree                                                                     */

typedef struct Node Node;

struct Node {
    Node *next;          /* next node in the same bucket of the parent */
    int is_dir;
    uint32_t hash;
    /* used by directories only: NULL and 0 for files and empty directories */
    Node **buckets;
    uint32_t nbuckets;   /* 0 or a power of two */
    uint32_t nchildren;
    /* used by files only */
    char *data;
    size_t size;
    /* name, not terminated by '\0' */
    size_t name_len;
    char name[];
};

static uint32_t hash_name(const char *s, size_t len)
{
    uint32_t h = 2166136261u; /* FNV-1a */
    for (size_t i = 0; i < len; i++) {
        h ^= (unsigned char)s[i];
        h *= 16777619u;
    }
    return h;
}

static Node *node_new(const char *name, size_t len, uint32_t hash, int is_dir)
{
    Node *n = xmalloc(sizeof *n + len);
    memset(n, 0, sizeof *n);
    memcpy(n->name, name, len);
    n->name_len = len;
    n->hash = hash;
    n->is_dir = is_dir;
    return n;
}

/* The slot that points to the child called name, or the empty slot at the end
   of its bucket. */
static Node **child_slot(Node *dir, const char *name, size_t len, uint32_t hash)
{
    Node **slot = &dir->buckets[hash & (dir->nbuckets - 1)];
    while (*slot) {
        Node *n = *slot;
        if (n->hash == hash && n->name_len == len && memcmp(n->name, name, len) == 0)
            break;
        slot = &n->next;
    }
    return slot;
}

static Node *child(Node *dir, const char *name, size_t len, uint32_t hash)
{
    if (!dir->is_dir || dir->nchildren == 0)
        return NULL;
    return *child_slot(dir, name, len, hash);
}

/* Moves the children into a table of `size` buckets (0 frees the table). */
static void resize(Node *dir, uint32_t size)
{
    Node **buckets = NULL;
    if (size) {
        buckets = xmalloc(size * sizeof *buckets);
        memset(buckets, 0, size * sizeof *buckets);
    }
    for (uint32_t i = 0; i < dir->nbuckets; i++) {
        Node *n = dir->buckets[i];
        while (n) {
            Node *next = n->next;
            Node **head = &buckets[n->hash & (size - 1)];
            n->next = *head;
            *head = n;
            n = next;
        }
    }
    free(dir->buckets);
    dir->buckets = buckets;
    dir->nbuckets = size;
}

/* The table keeps between a quarter of a child and one child per bucket (8 buckets at
   least, none when empty), so that find, which visits every bucket, costs what the
   children cost and not what they used to. */
static void grow(Node *dir)
{
    if (dir->nchildren >= dir->nbuckets)
        resize(dir, dir->nbuckets ? dir->nbuckets * 2 : 8);
}

static void shrink(Node *dir)
{
    if (dir->nchildren == 0)
        resize(dir, 0);
    else if (dir->nbuckets > 8 && dir->nchildren * 4 < dir->nbuckets)
        resize(dir, dir->nbuckets / 2);
}

static void node_free(Node *n)
{
    for (uint32_t i = 0; i < n->nbuckets; i++) {
        Node *c = n->buckets[i];
        while (c) {
            Node *next = c->next;
            node_free(c);
            c = next;
        }
    }
    free(n->buckets);
    free(n->data);
    free(n);
}

/* ------------------------------------------------------------------------ */
/* Input                                                                    */

typedef struct {
    const char *name;
    size_t len;
    uint32_t hash;
} Part;

typedef struct {
    Part parts[MAX_DEPTH];
    int count;
} Path;

static int is_alnum(char c)
{
    return (c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z');
}

static const char *skip_spaces(const char *p)
{
    while (*p == ' ')
        p++;
    return p;
}

/* A name: 1 to 255 letters or digits. Returns its end, or NULL. */
static const char *parse_name(const char *p, Part *part)
{
    const char *start = p;
    while (is_alnum(*p))
        p++;
    size_t len = (size_t)(p - start);
    if (len == 0 || len > MAX_NAME)
        return NULL;
    part->name = start;
    part->len = len;
    part->hash = hash_name(start, len);
    return p;
}

/* /name/name/...: at most 255 names. Returns its end, or NULL. */
static const char *parse_path(const char *p, Path *path)
{
    path->count = 0;
    if (*p != '/')
        return NULL;
    while (*p == '/') {
        if (path->count == MAX_DEPTH)
            return NULL;
        p = parse_name(p + 1, &path->parts[path->count]);
        if (!p)
            return NULL;
        path->count++;
    }
    return p;
}

/* At least one space, then the next token. */
static const char *separator(const char *p)
{
    return *p == ' ' ? skip_spaces(p) : NULL;
}

static int at_end(const char *p)
{
    return p && *skip_spaces(p) == '\0';
}

enum { END, LINE, BAD_LINE };

/* The next byte of stdin, read in blocks of 64 KiB; EOF at the end. */
static int next_byte(void)
{
    static char block[1 << 16];
    static size_t pos, len;
    if (pos == len) {
        len = fread(block, 1, sizeof block, stdin);
        pos = 0;
        if (len == 0)
            return EOF;
    }
    return (unsigned char)block[pos++];
}

/* One line from stdin, without its '\n', in buf. END at the end of the input: an
   unfinished last line counts as the end, like exit. BAD_LINE when the line holds a
   '\0' byte, which no command can contain and which would cut the text short. */
static int read_line(char **buf, size_t *cap)
{
    size_t len = 0;
    int bad = 0;
    for (;;) {
        int c = next_byte();
        if (c == EOF)
            return END;
        if (len + 1 >= *cap) {
            *cap = *cap ? *cap * 2 : 4096;
            *buf = xrealloc(*buf, *cap);
        }
        if (c == '\n') {
            (*buf)[len] = '\0';
            return bad ? BAD_LINE : LINE;
        }
        if (c == '\0')
            bad = 1;
        (*buf)[len++] = (char)c;
    }
}

/* ------------------------------------------------------------------------ */
/* Commands                                                                 */

/* The directory that should contain the last name of the path, or NULL. */
static Node *parent_of(Node *root, const Path *path)
{
    Node *n = root;
    for (int i = 0; i + 1 < path->count && n; i++) {
        const Part *p = &path->parts[i];
        n = child(n, p->name, p->len, p->hash);
    }
    return n && n->is_dir ? n : NULL;
}

static Node *lookup(Node *root, const Path *path)
{
    Node *parent = parent_of(root, path);
    const Part *last = &path->parts[path->count - 1];
    return parent ? child(parent, last->name, last->len, last->hash) : NULL;
}

static int create(Node *root, const Path *path, int is_dir)
{
    Node *parent = parent_of(root, path);
    if (!parent || parent->nchildren >= MAX_CHILDREN)
        return 0;
    const Part *last = &path->parts[path->count - 1];
    if (child(parent, last->name, last->len, last->hash))
        return 0;
    grow(parent);
    Node **slot = child_slot(parent, last->name, last->len, last->hash);
    *slot = node_new(last->name, last->len, last->hash, is_dir);
    parent->nchildren++;
    return 1;
}

static int delete(Node *root, const Path *path, int recursive)
{
    Node *parent = parent_of(root, path);
    if (!parent || parent->nchildren == 0)
        return 0;
    const Part *last = &path->parts[path->count - 1];
    Node **slot = child_slot(parent, last->name, last->len, last->hash);
    Node *n = *slot;
    if (!n || (n->nchildren > 0 && !recursive))
        return 0;
    *slot = n->next;
    parent->nchildren--;
    node_free(n);
    shrink(parent);
    return 1;
}

static void cmd_read(Node *root, const Path *path)
{
    Node *n = lookup(root, path);
    if (!n || n->is_dir) {
        fputs("no\n", stdout);
        return;
    }
    fputs("contenuto ", stdout);
    fwrite(n->data, 1, n->size, stdout);
    fputc('\n', stdout);
}

static void cmd_write(Node *root, const Path *path, const char *text, size_t size)
{
    Node *n = lookup(root, path);
    if (!n || n->is_dir) {
        fputs("no\n", stdout);
        return;
    }
    free(n->data);
    n->data = xmalloc(size);
    memcpy(n->data, text, size);
    n->size = size;
    printf("ok %zu\n", size);
}

/* find: depth-first walk that collects the matching paths, then one sort. */

typedef struct {
    char **paths;
    size_t count, cap;
    char *buf;            /* path of the directory being visited, MAX_PATH bytes */
    const Part *name;
} Finder;

static int same_name(const Node *n, const Part *p)
{
    return n->hash == p->hash && n->name_len == p->len && memcmp(n->name, p->name, p->len) == 0;
}

/* Appends "/name" to the path in buf; returns the new length. */
static size_t enter(Finder *f, const Node *n, size_t at)
{
    f->buf[at] = '/';
    memcpy(f->buf + at + 1, n->name, n->name_len);
    return at + 1 + n->name_len;
}

static void keep(Finder *f, size_t len)
{
    if (f->count == f->cap) {
        f->cap = f->cap ? f->cap * 2 : 16;
        f->paths = xrealloc(f->paths, f->cap * sizeof *f->paths);
    }
    char *p = xmalloc(len + 1);
    memcpy(p, f->buf, len);
    p[len] = '\0';
    f->paths[f->count++] = p;
}

/* The path is written only for matches and for directories to visit. */
static void collect(Finder *f, Node *dir, size_t at)
{
    for (uint32_t i = 0; i < dir->nbuckets; i++) {
        for (Node *n = dir->buckets[i]; n; n = n->next) {
            int match = same_name(n, f->name);
            if (!match && !(n->is_dir && n->nchildren > 0))
                continue;
            size_t end = enter(f, n, at);
            if (match)
                keep(f, end);
            if (n->is_dir)
                collect(f, n, end);
        }
    }
}

static int by_bytes(const void *a, const void *b)
{
    return strcmp(*(char *const *)a, *(char *const *)b);
}

static void cmd_find(Node *root, const Part *name)
{
    static char buf[MAX_PATH]; /* static: too large for a small stack */
    Finder f = { NULL, 0, 0, buf, name };
    collect(&f, root, 0);
    if (f.count == 0)
        fputs("no\n", stdout);
    else
        qsort(f.paths, f.count, sizeof *f.paths, by_bytes);
    for (size_t i = 0; i < f.count; i++) {
        fputs("ok ", stdout);
        fputs(f.paths[i], stdout);
        fputc('\n', stdout);
        free(f.paths[i]);
    }
    free(f.paths);
}

/* ------------------------------------------------------------------------ */
/* One line                                                                 */

/* Returns 0 on exit. */
static int run(Node *root, const char *line)
{
    static Path path;
    const char *p = skip_spaces(line);
    const char *word = p;
    while (*p && *p != ' ')
        p++;
    size_t len = (size_t)(p - word);

#define IS(w) (len == sizeof(w) - 1 && memcmp(word, w, len) == 0)
    if (IS("exit") && at_end(p))
        return 0;

    int ok = 0;
    if (IS("create") || IS("create_dir")) {
        p = separator(p);
        p = p ? parse_path(p, &path) : NULL;
        ok = at_end(p) && create(root, &path, IS("create_dir"));
    } else if (IS("delete") || IS("delete_r")) {
        p = separator(p);
        p = p ? parse_path(p, &path) : NULL;
        ok = at_end(p) && delete(root, &path, IS("delete_r"));
    } else if (IS("read")) {
        p = separator(p);
        p = p ? parse_path(p, &path) : NULL;
        if (at_end(p)) {
            cmd_read(root, &path);
            return 1;
        }
    } else if (IS("write")) {
        p = separator(p);
        p = p ? parse_path(p, &path) : NULL;
        p = p ? separator(p) : NULL;
        if (p && *p == '"') {
            const char *text = ++p;
            while (is_alnum(*p) || *p == ' ')
                p++;
            if (*p == '"' && at_end(p + 1)) {
                cmd_write(root, &path, text, (size_t)(p - text));
                return 1;
            }
        }
    } else if (IS("find")) {
        Part name;
        p = separator(p);
        p = p ? parse_name(p, &name) : NULL;
        if (at_end(p)) {
            cmd_find(root, &name);
            return 1;
        }
    }
#undef IS

    fputs(ok ? "ok\n" : "no\n", stdout);
    return 1;
}

int main(void)
{
    Node *root = node_new("", 0, 0, 1);
    char *line = NULL;
    size_t cap = 0;
    for (;;) {
        int kind = read_line(&line, &cap);
        if (kind == END)
            break;
        if (kind == BAD_LINE)
            fputs("no\n", stdout);
        else if (!run(root, line))
            break;
    }
    free(line);
    node_free(root);
    return 0;
}
