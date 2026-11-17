/* Read-only process and volume observation for the packaged macOS runtime.
 * Process output preserves the existing ps-compatible start-time and process-table formats. */
#include <sys/types.h>
#include <sys/sysctl.h>
#include <sys/proc.h>
#include <sys/attr.h>
#include <sys/stat.h>
#include <errno.h>
#include <limits.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#include <uuid/uuid.h>

static char state(int value) {
    switch (value) {
        case SIDL: return 'I';
        case SRUN: return 'R';
        case SSLEEP: return 'S';
        case SSTOP: return 'T';
        case SZOMB: return 'Z';
        default: return '?';
    }
}

/* Use an inherited open object so a path replacement cannot substitute the observed volume. */
static int volume_identity(void) {
    struct stat status;
    struct attrlist request = { .bitmapcount = ATTR_BIT_MAP_COUNT, .volattr = ATTR_VOL_INFO | ATTR_VOL_UUID };
    struct { uint32_t length; uuid_t volume; } reply = {0};
    if (fstat(3, &status) || (!S_ISREG(status.st_mode) && !S_ISDIR(status.st_mode)) ||
        fgetattrlist(3, &request, &reply, sizeof(reply), 0) || reply.length != sizeof(reply) ||
        uuid_is_null(reply.volume)) return 2;
    char volume[37];
    uuid_unparse_lower(reply.volume, volume);
    printf("%s\n", volume);
    return 0;
}

int main(int argc, char **argv) {
    if (argc == 2 && strcmp(argv[1], "volume") == 0) return volume_identity();
    int selected = -1;
    if (argc == 3 && strcmp(argv[1], "snapshot") == 0) {
        char *end = NULL;
        errno = 0;
        long parsed = strtol(argv[2], &end, 10);
        if (errno || !end || *end || parsed < 2 || parsed > INT_MAX) return 2;
        selected = (int)parsed;
    } else if (argc != 2 || strcmp(argv[1], "list") != 0) return 2;

    int mib[3] = { CTL_KERN, KERN_PROC, KERN_PROC_ALL };
    struct kinfo_proc *processes = NULL;
    size_t length = 0;
    for (int attempt = 0; attempt < 3; attempt++) {
        if (sysctl(mib, 3, NULL, &length, NULL, 0)) return 2;
        size_t capacity = length + 1024 * sizeof(struct kinfo_proc);
        if (capacity > 65536 * sizeof(struct kinfo_proc)) return 2;
        processes = malloc(capacity);
        if (!processes) return 2;
        length = capacity;
        if (sysctl(mib, 3, processes, &length, NULL, 0) == 0) break;
        int failure = errno;
        free(processes); processes = NULL;
        if (failure != ENOMEM) return 2;
    }
    if (!processes || length % sizeof(struct kinfo_proc)) { free(processes); return 2; }
    int found = 0;
    for (size_t index = 0; index < length / sizeof(struct kinfo_proc); index++) {
        struct kinfo_proc *row = &processes[index];
        if (selected >= 0) {
            if (row->kp_proc.p_pid != selected) continue;
            char start[64];
            time_t seconds = row->kp_proc.p_starttime.tv_sec;
            struct tm local;
            if (!localtime_r(&seconds, &local) || !strftime(start, sizeof(start), "%a %b %e %H:%M:%S %Y", &local)) { free(processes); return 2; }
            printf("%s %c\n", start, state(row->kp_proc.p_stat));
            found = 1; break;
        }
        printf("%d %d %d %c\n", row->kp_proc.p_pid, row->kp_eproc.e_ppid, row->kp_eproc.e_pgid, state(row->kp_proc.p_stat));
        found = 1;
    }
    free(processes);
    return found ? 0 : 1;
}
