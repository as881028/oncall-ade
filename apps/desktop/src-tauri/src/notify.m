#import <UserNotifications/UserNotifications.h>
#import <Foundation/Foundation.h>
#include <stdatomic.h>

// 0 idle, 1 requesting, 2 granted, 3 denied, 4 failed, 5 not bundled
static atomic_int status;
static UNUserNotificationCenter *center(void) {
    if (![[NSBundle mainBundle] bundleIdentifier] ||
        ![[[NSBundle mainBundle] bundlePath] hasSuffix:@".app"]) {
        status = 5;
        return nil;
    }
    return [UNUserNotificationCenter currentNotificationCenter];
}

@interface ADEDelegate : NSObject <UNUserNotificationCenterDelegate>
@end
@implementation ADEDelegate
- (void)userNotificationCenter:(UNUserNotificationCenter *)center
       willPresentNotification:(UNNotification *)note
       withCompletionHandler:(void (^)(UNNotificationPresentationOptions))completion {
    completion(UNNotificationPresentationOptionBanner | UNNotificationPresentationOptionList);
}
@end

int ade_notification_status(void) { return status; }
void ade_authorize(bool prompt) {
    @autoreleasepool {
        UNUserNotificationCenter *c=center();
        if (!c) return;
        static ADEDelegate *delegate;
        static dispatch_once_t once;
        dispatch_once(&once, ^{delegate=[ADEDelegate new];});
        c.delegate=delegate;
        status=1;
        if (prompt) {
            [c requestAuthorizationWithOptions:UNAuthorizationOptionAlert completionHandler:^(BOOL granted,NSError *error){
                status=error?4:(granted?2:3);
            }];
        } else {
            [c getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *s){
                status=s.authorizationStatus==UNAuthorizationStatusAuthorized?2:3;
            }];
        }
    }
}
void ade_notify(const char *message) {
    @autoreleasepool {
        UNUserNotificationCenter *c=center();
        if (!c) return;
        UNMutableNotificationContent *content=[UNMutableNotificationContent new];
        content.title=@"Oncall ADE · 演練";
        content.body=[NSString stringWithUTF8String:message];
        UNNotificationRequest *request=[UNNotificationRequest requestWithIdentifier:NSUUID.UUID.UUIDString content:content trigger:nil];
        [c addNotificationRequest:request withCompletionHandler:^(NSError *err){ if (err) status=4; }];
    }
}
