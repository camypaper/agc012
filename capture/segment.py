"""Where the matches are in a video that is still coming in. The clock is read and the matches are split by the product
(matchread.read_clock / find_matches); here is only what a shared tab adds: when a match is over, and when it was interrupted.
add() takes one look a second and gives back events: clip (a match to read), broken (this match cannot be read), more (the rest of the
match that was `of`), and keep (nothing before this second is needed any more). A clip with `part`: nothing more came, with time left on its clock. With `early` also begin: a match is on, and this is
where its clip will begin, unless its first looks turn out to be misreads (then the clip says another t0 or first_t)."""
AFTER = 42.0         # live.py --after: this long after its last clock a match is over, the result screens included
HEAD = 25.0          # before the first clock: the opening screen is looked for up to 18 s before the start (stage_and_rule)
IDLE = 45.0          # kept while no match is on: HEAD, and the time until a new start is certain
SURE = 6             # live.plan: more reads than this after a new start, and it is no misread
LEAST = 10           # reads: fewer is no match but a misread or two
DRIFT = 1.5          # the clock runs with the time: time + clock moves less than 1 s by rounding
SHOWN = 2.1          # a clock is on the screen for 1 s after it was read, and a cut starts at the key frame up to 1 s before
LEFT = 10            # a match last seen with more than this on the clock ended by a knockout or was cut
HOLE = 10.0          # no clock and no match screen for this long inside a match: something else was there (in 22 real matches 6 s at most). A wrong
                     # clock says no more than none: so long the clock may come back to where it should be by then
STILL = 15.0         # the same clock for this long: the picture stands (5:00 stands for 3 s)
STILL_END = 45.0     # ... at 0:00, where it may stand longer
LONGEST = 900.0      # no match goes on for this long


def median(x):
    x = sorted(x)
    return x[len(x) // 2]


def begins(looks):
    return any(c >= 298 or 178 <= c <= 180 for _, c, _ in looks[:3])         # 5:00 stands for 3 s: a match that is seen whole shows it


def shown(own, looks):
    """Looks off the clock, after (or before) its look `own`: is a picture with another clock there (sought, paused, another speed), or are they
    misreads? What is taken for a clock by mistake does not count down, and has nothing to do with where the clock was."""
    if abs(looks[0][1] - own[1]) <= 3:
        return True
    looks = sorted(looks)
    return any(a[1] > c[1] and all(0 <= x[1] - y[1] <= 5 * (y[0] - x[0]) for x, y in ((a, b), (b, c))) for a, b, c in zip(looks, looks[1:], looks[2:]))


class Segments:
    def __init__(self, find_matches, after=AFTER, n=0, lost=False, early=False):
        """n: the ids already given. lost: a reading before this one broke down, maybe in the middle of a match."""
        self.find, self.after, self.early = find_matches, after, early
        self.told = None         # early: the first look of the match whose begin was said
        self.reads, self.over, self.gaps, self.now = [], [], [], 0.0
        self.late = []           # (from when, by how much) a gap held the clock up
        self.huds = []           # when the match screen was there without a clock to go by
        self.raw = []            # the last looks as they were read, misreads too: what broken is told with
        self.why = None          # the match being seen cannot be read
        self.prev = None         # the last match that is over: id, last clock
        self.floor, self.n, self.out = 0.0, n, []
        self.misread = 0         # looks of this match that were thrown away as misreads
        if lost:
            self.prev = dict(id=0, clock=LEFT + 1, cut=True)

    def say(self, what, **k):
        self.out.append(dict(what=what, **k))

    def add(self, t, clock=None, box=None, overtime=False, screen=None):
        """screen(near): is the match screen there, whatever its clock says? near: it was there up to HOLE ago. Asked only in the middle of a
        match, when the clock is not read or is not the one expected. It keeps a match going, and begins none."""
        self.now = max(self.now, t)
        if screen and self.unsure(t, clock) and screen(t - max([self.reads[-1][0], *self.huds[-1:]]) <= HOLE):
            self.huds.append(t)
        if clock is not None:
            self.reads.append((t, clock, box))
            self.forget()
            self.raw = self.raw[-39:] + [(round(t, 1), clock)]
        if overtime:
            self.over.append(t)
        self.settle(clock is not None)
        if self.why and len(self.reads) > 60:        # it will not be read: only its end is still looked for
            del self.reads[:-30]
        out, self.out = self.out, []
        return out

    def gap(self, a, b):
        """No picture came from a to b."""
        if self.reads and self.reads[0][0] < b:
            self.gaps.append((a, b))

    def finish(self):
        """Nothing more comes."""
        while self.reads:
            head, rest = self.parts()
            self.close(head, min(self.now, self.last(head, rest) + self.after, rest[0][0] - 1 if rest else self.now), rest, cut=not rest)
        out, self.out = self.out, []
        return out

    # ---------------------------------------------------------------- inside
    def at(self, r):
        """When this look says the clock is at 0:00, without what the gaps before it held it up."""
        return r[0] + r[1] - sum(x for b, x in self.late if r[0] >= b)

    def off(self, r, ref):
        """This look is not of the clock that is at 0:00 at ref. 5:00 and 0:00 stand for some seconds."""
        return abs(self.at(r) - ref) > (DRIFT if 0 < r[1] not in (180, 300) else 8)

    def resume(self, head, end=False):
        """The gaps inside the match: does the clock go on after them? As if nothing had happened, or held up for no longer than the gap (the sender
        stood still). Why the match cannot be read, or None. A gap stays in self.gaps until three looks after it agree; end: no more come, one
        will do, and what does not fit is left to whole()."""
        while True:
            gaps = [g for g in self.gaps if head[0][0] < g[0] and g[1] <= head[-1][0]]
            if not gaps:
                return None
            if head[-1][1] > 0 and any(b - a > HOLE for a, b in gaps):
                return '止まった'
            run = [r for r in head if 0 < r[1] not in (180, 300)]
            length = 0
            for i, (a, b) in enumerate(gaps):              # gaps with hardly a look between them are judged as one
                length += b - a
                until = gaps[i + 1][0] if i + 1 < len(gaps) else head[-1][0]
                after = [r for r in run if b <= r[0] <= until]
                if len(after) >= 3:
                    break
            done = gaps[:i + 1]
            before = [r for r in run if r[0] <= done[0][0]][-15:]
            if not before:
                return '止まった' if after else None
            ref = median([self.at(r) for r in before])
            late = [self.at(r) - ref for r in after]
            if end:
                same = [x for x in late if -DRIFT <= x <= length + DRIFT]
            else:
                same = next((s for s in ([y for y in late if abs(y - x) <= DRIFT] for x in late) if len(s) >= 3), [])
            if same:
                x = median(same)
                if not -DRIFT <= x <= length + DRIFT:
                    return '飛んだ' if x < 0 or after[0][1] > before[-1][1] else '止まった'
                self.late.append((done[-1][1], x))          # from here on the clock is where these looks have it
            elif not end and head[-1][0] - done[-1][1] <= HOLE:
                return None
            self.gaps = [g for g in self.gaps if g not in done]

    def unsure(self, t, clock):
        if self.why or len(self.reads) < LEAST:
            return False
        run = [self.at(r) for r in self.reads if 0 < r[1] not in (180, 300)][:15]         # as the match began: misreads that go on do not outvote it
        return clock is None or bool(run) and self.off((t, clock), median(run))

    def held(self, a, b):
        """The match screen was there from a to b, never hidden for longer than HOLE."""
        x = [a, *(h for h in self.huds if a < h < b), b]
        return all(q - p <= HOLE for p, q in zip(x, x[1:]))

    def forget(self):
        """The clock is back where it should be by now: the looks in between were misreads. (Not when it had stood or slowed down there: the picture did.)"""
        rs, at = self.reads, self.at
        ref = at(rs[-1])
        k = len(rs) - 1                          # rs[k:]: the looks that go on to this one
        while k and abs(at(rs[k - 1]) - ref) <= DRIFT:
            k -= 1
        i = k - 1
        while i >= 0 and rs[k][0] - rs[i][0] <= self.after and self.off(rs[i], ref):
            i -= 1
        if i < 0 or i == k - 1 or rs[k][0] - rs[i][0] > self.after or abs(rs[i + 1][1] - rs[i][1]) <= 3:
            return
        near = rs[max(0, i - 14):]
        votes = lambda x: sum(abs(at(r) - x) <= DRIFT for r in near)
        if votes(ref) > max(votes(at(r)) for r in rs[i + 1:k]):      # else it is this look that is wrong, or it is too early to say
            self.misread += k - i - 1
            del rs[i + 1:k]

    def parts(self):
        """The reads of the first match, and those after it."""
        ms = self.find(self.reads, self.now)
        if len(ms) < 2:
            return self.reads, []
        s = ms[1]['start']
        k = next((i for i, r in enumerate(self.reads) if r[0] > s + 0.1), len(self.reads))
        return self.reads[:k], self.reads[k:]

    def last(self, head, rest=()):
        t = head[-1][0]
        if len(head) >= LEAST:
            for x in self.huds:
                if t < x <= t + HOLE and not (rest and x >= rest[0][0]):
                    t = x
        for x in self.over:                      # overtime: the clock is hidden, the match screen is there (live.plan)
            if t < x <= t + 13:
                t = x
        return t

    def settle(self, new):
        while self.reads:
            head, rest = self.parts()
            if new:
                self.check(head)
                new = False
                if head[0] is not self.reads[0]:           # begun again
                    continue
            last = self.last(head, rest)
            if len(rest) > SURE and self.now - last > HOLE:
                if not self.why and len(head) >= LEAST and head[-1][1] > LEFT and rest[0][0] - last <= HOLE and not begins(rest):
                    self.broken('飛んだ', head)          # at once in the middle of a match, further up: sought back
                self.close(head, min(last + self.after, rest[0][0] - 1), rest)
            elif not rest and self.now - last >= self.after:
                self.close(head, last + self.after, [])
            else:
                break
        first = self.reads[0][0] if self.reads and not self.why else None
        if self.early and first not in (None, self.told) and len(self.reads) > SURE and not self.parts()[1]:
            self.told = first
            self.say('begin', t0=max(self.floor, first - HEAD, 0.0), first_t=first)
        self.say('keep', t=self.now - IDLE if first is None else min(first - HEAD - 2, self.now - IDLE))

    def check(self, head):
        if self.why:
            return
        p = self.prev
        if p and len(head) >= 3 and (not begins(head) or p['clock'] > LEFT and all(c <= p['clock'] < 300 for _, c, _ in head[:3])):
            # the clock goes on from where it was, or from the middle: the match before had been interrupted, or it is seen once more
            self.why = 'more'
            self.n += 1
            self.say('more', id=self.n, of=p['id'], t=head[0][0])
            return
        why = self.resume(head)
        if why:
            self.gaps = []
            return self.broken(why, head)
        t, c, _ = head[-1]
        stands = t - next((b[0] for a, b in zip(head[-2::-1], head[:0:-1]) if a[1] != c), head[0][0])      # since the first look with this clock
        if stands > (STILL if c else STILL_END) or t - head[0][0] > LONGEST:
            return self.broken('止まった', head)
        if any(head[0][0] < a and b <= t for a, b in self.gaps):          # not yet known what the clock does after a gap
            return
        # not the clock standing still: before the start, and at 0:00
        run = [r for r in head if 0 < r[1] not in (180, 300)]
        before = [r for r in run if r[0] < t - HOLE][-15:]
        if len(before) < 3:
            return
        ref = median([self.at(r) for r in before])
        k = next((i for i in range(len(run), 0, -1) if not self.off(run[i - 1], ref)), 0)
        own, looks = run[k - 1], run[k:]
        # it has not come back for so long, and what is there instead is a clock
        if not k or len(looks) < 3 or looks[-1][0] - own[0] <= HOLE or not shown(own, looks):
            return
        at = [self.at(r) for r in looks[-3:]]
        again = next((i for i, r in enumerate(self.reads) if r[0] > own[0] and r[1] == 300 and not self.off(r, at[-1])), None)
        if again is None and self.held(own[0], t):           # the match is still on: whole() says at its end whether the clock came back
            return
        if max(at) - min(at) > DRIFT:
            self.broken('止まった' if stands >= 3 else '速さが違う', head)
        else:
            self.broken('飛んだ' if at[-1] < ref or looks[0][1] > own[1] else '止まった', head)
        if again is not None:                    # back to the start: that one is seen from here on
            self.floor = own[0] + SHOWN
            self.reads = self.reads[again:]
            self.prev, self.why, self.late = None, None, []

    def whole(self, head):
        """At the end of a match, all of it at once: (the reads that are its own, why it cannot be read or None)."""
        run = [r for r in head if 0 < r[1] not in (180, 300)]
        if len(run) < LEAST:
            return head, None
        ref = median([self.at(r) for r in run])
        # wrong reads at either end: with a clock that goes on from the next one, the match was held up there; else, if no other clock runs there, they are misreads
        for side in (1, -1):
            x = head[::side]
            if x[0][1] in (0, 180, 300):               # of a clock that stands, the look next to the running one
                k = next(i for i, r in enumerate(x) if r[1] != x[0][1])
                if self.off(x[k - 1], ref) and abs(x[k - 1][1] - x[k][1]) <= 3:
                    return head, '途中で止まった'
                x = x[k:]
            k = next((i for i, r in enumerate(x) if not self.off(r, ref)), 0)
            if k and abs(x[k - 1][1] - x[k][1]) <= 3:
                return head, '途中で止まった'
            if k and (k <= 2 or not shown(x[k], x[:k][::-1])) and len(x) < len(head) + 1 and x[0] is head[::side][0]:
                head = head[k:] if side == 1 else head[:-k]
        n = 0
        for r in head:                                 # three in a row: no misread
            n = n + 1 if self.off(r, ref) else 0
            if n >= 3:
                return head, '飛んだ'
        for a, b in zip(head, head[1:]):
            if b[0] - a[0] > HOLE and (a[1] or b[1]) and not self.held(a[0], b[0]):
                return head, '試合の画面が見えない時間があった'
        return head, None

    def broken(self, why, head):
        self.why = why
        self.n += 1
        self.id = self.n
        self.say('broken', id=self.n, why=why, t0=head[0][0], t1=self.now, first=head[0][1], last=head[-1][1], looks=self.raw)

    def close(self, head, end, rest, cut=False):
        """cut: it is over because nothing more comes (finish), not because its clock was gone for long."""
        if not self.why and len(head) >= LEAST:
            why = self.resume(head, end=True)
            own, why = (head, why) if why else self.whole(head)
            if why:
                self.broken(why, head)
            elif own is not head:
                self.misread += len(head) - len(own)
                head, end = own, min(end, self.last(own, rest) + self.after)
        first, last = head[0], head[-1]
        if self.why:
            pid = self.prev['id'] if self.why == 'more' else self.id
            self.prev = dict(id=pid, clock=last[1], cut=True)
        elif len(head) < LEAST:
            run = [self.at(r) for r in head if 0 < r[1]]
            if len(run) >= 3 and max(run) - min(run) <= 3 + DRIFT and first[1] > last[1]:      # a clock that ran, for some seconds only: what comes next goes on from it
                self.broken('始まってすぐ切れた', head)
                self.prev = dict(id=self.id, clock=last[1], cut=True)
            else:
                self.say('small', t=first[0], reads=len(head))
        else:
            self.n += 1
            over = any(last[0] < x <= end for x in self.over)
            self.say('clip', id=self.n, t0=max(self.floor, first[0] - HEAD, 0.0), t1=end, first=first[1], last=last[1], first_t=first[0], last_t=last[0], misread=self.misread,
                     over=over, **(dict(part=True) if cut and last[1] > 0 and not over else {}))
            self.prev = dict(id=self.n, clock=last[1], cut=False)
        self.floor = last[0] + SHOWN
        self.reads, self.why, self.misread = rest, None, 0
        self.late = [x for x in self.late if x[0] > end]
        self.over = [x for x in self.over if x > end]
        self.huds = [x for x in self.huds if x > end]
        self.gaps = [g for g in self.gaps if g[1] > end]
