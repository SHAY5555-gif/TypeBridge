// Optional macOS preview accessory for a USB mirror. Compile with ARC.
// The mirror supplies its own NSWindow, pinned USB serial and bundled worker.
// Only accessibility value assignment submits a complete string. No global
// event taps, keyboard simulation, clipboard, cross-window search or Return.
#import <Cocoa/Cocoa.h>
#include <stdatomic.h>

@interface TBMirrorLink : NSObject
@property (copy) BOOL (^focused)(void);
@property (copy) void (^changed)(NSString *);
@property (nonatomic, readonly) NSString *status;
@property (nonatomic, readonly) NSUInteger sequence;
@property (nonatomic, readonly) NSString *generation;
- (BOOL)reservingText;
- (void)open:(NSString *)serial worker:(NSURL *)worker;
- (void)cancel;
- (void)close;
- (BOOL)submit:(NSString *)value;
@end

@implementation TBMirrorLink {
    NSTask *_process;
    NSFileHandle *_writer;
    dispatch_queue_t _io;
    NSString *_state;
    _Atomic(NSUInteger) _epoch;
    NSUInteger _editor, _next, _pending, _requestedAt;
    double _quietUntil;
}

- (instancetype)init {
    if ((self = [super init])) {
        _io = dispatch_queue_create("ime.agent.writer", DISPATCH_QUEUE_SERIAL);
        _state = _status = @"DISCONNECTED";
    }
    return self;
}

- (void)show:(NSString *)status {
    _status = status;
    if (_changed) _changed(status);
}

- (NSUInteger)sequence { return _next; }
- (NSString *)generation {
    return [NSString stringWithFormat:@"%lu.%lu", (unsigned long)_epoch, (unsigned long)_next];
}

- (void)cancel {
    ++_epoch;
    if (_pending) [self show:@"UNKNOWN"];
}

- (BOOL)reservingText {
    return _pending || NSProcessInfo.processInfo.systemUptime < _quietUntil;
}

- (void)close {
    [self cancel];
    _pending = 0;
    NSFileHandle *old = _writer;
    NSTask *process = _process;
    _writer = nil;
    _process = nil;
    _state = @"DISCONNECTED";
    _editor = 0;
    dispatch_async(_io, ^{ [old closeAndReturnError:nil]; });
    // A stalled worker can also be blocking the serial writer. Terminate independently.
    if (process) dispatch_after(dispatch_time(DISPATCH_TIME_NOW, NSEC_PER_SEC),
                               dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
        if (process.running) [process terminate];
    });
}

- (void)receive:(NSString *)line {
    NSArray<NSString *> *parts = [line componentsSeparatedByString:@" "];
    if (parts.count != 3) return;
    NSUInteger key = parts[1].integerValue;
    if ([parts[0] isEqualToString:@"STATE"]) {
        if (!key) {
            BOOL pending = _pending != 0;
            [self close];
            [self show:pending ? @"UNKNOWN" : parts[2]];
            return;
        }
        if (key != _editor) ++_epoch;
        _editor = key;
        _state = parts[2];
        if (!_pending) [self show:_state];
    } else if ([parts[0] isEqualToString:@"CHECK"] && key && key == _pending) {
        BOOL allow = _epoch == _requestedAt && _focused && _focused();
        NSUInteger epoch = _requestedAt;
        NSFileHandle *writer = _writer;
        dispatch_async(_io, ^{
            BOOL current = allow && self->_epoch == epoch;
            NSString *reply = [NSString stringWithFormat:@"%@ %lu\n", current ? @"ALLOW" : @"CANCEL", (unsigned long)key];
            [writer writeData:[reply dataUsingEncoding:NSASCIIStringEncoding] error:nil];
        });
    } else if ([parts[0] isEqualToString:@"ACK"] && key && key == _pending) {
        _pending = 0;
        BOOL accepted = [parts[2] isEqualToString:@"COMMIT_ACCEPTED"];
        _quietUntil = NSProcessInfo.processInfo.systemUptime + (accepted ? 0.15 : 0.65);
        [self show:accepted && _epoch != _requestedAt ? @"UNKNOWN" : parts[2]];
    }
}

- (void)open:(NSString *)serial worker:(NSURL *)worker {
    if (_process || !serial.length || !worker.isFileURL ||
        [serial rangeOfCharacterFromSet:NSCharacterSet.whitespaceAndNewlineCharacterSet].location != NSNotFound) return;
    [self show:@"CONNECTING"];
    NSTask *process = [NSTask new];
    process.executableURL = [NSURL fileURLWithPath:@"/usr/bin/python3"];
    process.arguments = @[@"-I", @"-B", @"-u", worker.path];
    NSPipe *in = [NSPipe pipe], *out = [NSPipe pipe];
    process.standardInput = in;
    process.standardOutput = out;
    process.standardError = NSFileHandle.fileHandleWithNullDevice;
    _process = process;
    NSFileHandle *writer = _writer = in.fileHandleForWriting;
    NSFileHandle *reader = out.fileHandleForReading;
    __weak typeof(self) weakSelf = self;
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        @autoreleasepool {
            if ([process launchAndReturnError:nil]) {
                NSData *hello = [[serial stringByAppendingString:@"\n"] dataUsingEncoding:NSUTF8StringEncoding];
                [writer writeData:hello error:nil];
                NSMutableData *buffer = [NSMutableData data];
                while (buffer.length < 512) {
                    // The worker is persistent. Do not wait for a full block or EOF.
                    NSData *chunk = reader.availableData;
                    if (!chunk.length) break;
                    [buffer appendData:chunk];
                    const char *newline;
                    while ((newline = memchr(buffer.bytes, '\n', buffer.length))) {
                        NSUInteger length = newline - (const char *)buffer.bytes;
                        NSString *line = [[NSString alloc] initWithBytes:buffer.bytes length:length encoding:NSASCIIStringEncoding];
                        [buffer replaceBytesInRange:NSMakeRange(0, length + 1) withBytes:NULL length:0];
                        dispatch_async(dispatch_get_main_queue(), ^{
                            TBMirrorLink *link = weakSelf;
                            if (link && link->_process == process) [link receive:line];
                        });
                    }
                }
            }
            dispatch_async(dispatch_get_main_queue(), ^{
                TBMirrorLink *link = weakSelf;
                if (!link || link->_process != process) return;
                BOOL writing = link->_pending != 0;
                BOOL unavailable = link->_editor == 0 && ![link.status isEqualToString:@"CONNECTING"];
                [link close];
                if (!unavailable) [link show:writing ? @"UNKNOWN" : @"DISCONNECTED"];
            });
        }
    });
}

- (BOOL)submit:(NSString *)value {
    // Suppress an adjacent simulated suffix even when this assignment is rejected.
    _quietUntil = NSProcessInfo.processInfo.systemUptime + 0.65;
    if (![value isKindOfClass:NSString.class] || !value.length || value.length > 8192 ||
        ![_state isEqualToString:@"READY"] || !_writer || _pending || !_focused || !_focused()) return NO;
    NSData *utf8 = [value dataUsingEncoding:NSUTF8StringEncoding];
    if (!utf8.length) return NO;
    NSUInteger epoch = _requestedAt = _epoch;
    NSUInteger request = _pending = ++_next;
    NSString *line = [NSString stringWithFormat:@"%lu %lu %@\n", (unsigned long)request,
                      (unsigned long)_editor, [utf8 base64EncodedStringWithOptions:0]];
    NSData *packet = [line dataUsingEncoding:NSASCIIStringEncoding];
    NSFileHandle *writer = _writer;
    [self show:@"PENDING"];
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 2500 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
        if (self->_pending != request) return;
        [self close];
        [self show:@"UNKNOWN"];
    });
    dispatch_async(_io, ^{
        __block BOOL valid = NO;
        dispatch_sync(dispatch_get_main_queue(), ^{
            valid = request == self->_pending && epoch == self->_epoch && self.focused && self.focused();
        });
        if (valid && [writer writeData:packet error:nil]) return;
        dispatch_async(dispatch_get_main_queue(), ^{
            if (self->_pending != request) return;
            self->_pending = 0;
            self->_quietUntil = NSProcessInfo.processInfo.systemUptime + 0.65;
            [self show:valid ? @"UNKNOWN" : @"FOCUS_CHANGED"];
        });
    });
    return YES;
}
@end

@interface TBMirrorField : NSTextField
@property (strong) TBMirrorLink *link;
@property (copy) NSString *serial;
@property (strong) NSURL *worker;
@property (copy) NSString *operation;
@property (copy) NSString *refused;
@end

@implementation TBMirrorField
- (BOOL)acceptsFirstResponder { return NO; }
- (void)mouseDown:(NSEvent *)event { [self.link open:self.serial worker:self.worker]; }
- (NSString *)accessibilityHelp {
    NSString *status = self.refused ? @"NOT_SENT" : self.link.status;
    return [NSString stringWithFormat:@"%@ %lu %@ %@", status ?: @"DISCONNECTED",
            (unsigned long)self.link.sequence, self.refused ?: self.operation ?: @"-", self.link.generation];
}
- (void)setAccessibilityValue:(id)value {
    NSString *request = NSUUID.UUID.UUIDString;
    NSString *text = [value isKindOfClass:NSString.class] ? value : nil;
    // A record separator cannot occur in accepted plain input. The companion
    // includes the observed window generation and a caller-generated UUID.
    if ([text hasPrefix:@"\036TB1 "]) {
        NSRange separator = [text rangeOfString:@" " options:0 range:NSMakeRange(5, text.length - 5)];
        NSUInteger offset = NSMaxRange(separator);
        if (separator.location == NSNotFound || text.length <= offset + 37 ||
            [text characterAtIndex:offset + 36] != ' ') {
            text = nil;
        } else {
            NSString *token = [text substringWithRange:NSMakeRange(5, separator.location - 5)];
            NSString *key = [text substringWithRange:NSMakeRange(offset, 36)];
            NSUUID *uuid = [[NSUUID alloc] initWithUUIDString:key];
            if (uuid) request = uuid.UUIDString;
            text = uuid && [token isEqual:self.link.generation] ? [text substringFromIndex:offset + 37] : nil;
        }
    }
    if ([self.link submit:text]) {
        self.operation = request;
    } else {
        self.refused = request;
        self.stringValue = @"AI !";
    }
}
- (BOOL)isAccessibilitySelectorAllowed:(SEL)selector {
    if (selector == @selector(setAccessibilityValue:)) return YES;
    return [super isAccessibilitySelectorAllowed:selector];
}
- (void)lostFocus:(NSNotification *)note { [self.link cancel]; }
- (void)willClose:(NSNotification *)note { [self.link close]; }
@end

// Keep the returned link in the mirror and call cancel on a pointer down,
// navigation or disconnect so a queued operation cannot follow the user's click.
TBMirrorLink *TBInstallAgentInput(NSWindow *window, NSString *serial, NSURL *worker) {
    TBMirrorField *field = [[TBMirrorField alloc] initWithFrame:NSMakeRect(0, 0, 62, 23)];
    field.editable = NO;
    field.selectable = NO;
    field.alignment = NSTextAlignmentCenter;
    field.bezelStyle = NSTextFieldRoundedBezel;
    field.accessibilityElement = YES;
    field.accessibilityRole = NSAccessibilityTextFieldRole;
    field.accessibilityLabel = @"TypeBridge AI";
    field.accessibilityIdentifier = @"typebridge.insert_text";
    field.serial = serial;
    field.worker = worker;
    field.link = [TBMirrorLink new];
    __weak NSWindow *mirror = window;
    __weak TBMirrorField *view = field;
    field.link.focused = ^BOOL{
        return mirror && mirror.isVisible && mirror.isKeyWindow && NSApp.isActive && !mirror.attachedSheet;
    };
    field.link.changed = ^(NSString *status) {
        NSString *label = @"AI ·";
        if ([status isEqualToString:@"READY"]) label = @"AI";
        else if ([status isEqualToString:@"COMMIT_ACCEPTED"]) label = @"AI ↗";
        else if ([status isEqualToString:@"CONNECTING"] || [status isEqualToString:@"PENDING"]) label = @"AI …";
        else if ([status isEqualToString:@"UNKNOWN"]) label = @"AI ?";
        else if (![status isEqualToString:@"NO_EDITOR"]) label = @"AI !";
        view.stringValue = label;
        view.refused = nil;
        view.toolTip = [@"TypeBridge AI · " stringByAppendingString:status];
    };
    NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
    [center addObserver:field selector:@selector(lostFocus:) name:NSWindowDidResignKeyNotification object:window];
    [center addObserver:field selector:@selector(lostFocus:) name:NSApplicationDidResignActiveNotification object:NSApp];
    [center addObserver:field selector:@selector(willClose:) name:NSWindowWillCloseNotification object:window];
    NSTitlebarAccessoryViewController *item = [NSTitlebarAccessoryViewController new];
    item.view = field;
    item.layoutAttribute = NSLayoutAttributeRight;
    [window addTitlebarAccessoryViewController:item];
    [field.link open:serial worker:worker];
    return field.link;
}
