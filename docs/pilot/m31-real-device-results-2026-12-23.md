# M31 Real Device Results, 23 Dec 2026

Second phone run, after M31. It follows [the real device test sheet](m30-real-device-test-sheet.md) in Telugu. Fake data only. No Work Codes, coordinates, keys or real phone numbers are recorded here.

## Setup

| Item | Value |
| --- | --- |
| Phone | OnePlus CPH2447, Android 16, over USB |
| Build | Local release APK (arm64), debug-signed. First build `cdcb32f`, second build `296cd92`, third build with the fix for reported problems |
| Database | Hosted Kootha project, 90 migrations at the start and 92 for the last two rows |
| Driven by | Claude through Android Studio's device view, with AP choosing the photo, allowing location and switching Airplane mode |

## Results

| Action | Result | Note |
| --- | --- | --- |
| Switch to Telugu | Pass | Remembered after the app is closed. |
| Registration with empty boxes | Pass | Every missing field named in Telugu, in red. Nothing sent. |
| Call Admin | Pass | Opens the phone's call options. No call made. |
| Wrong Work Code | Pass | Refused. Message was English and green: fixed. |
| Right Work Code, Start Work | Pass | Day Running on the server. |
| Start location without agreeing | Pass | Refused with a clear message. |
| Allow location, points arrive | Pass | About one a minute. Android accepts this answer only from a finger on the phone. |
| Save location now | Pass | Message was English: fixed. |
| Break and resume | Pass | Location pauses. After a break the driver must start location again. |
| Proof note, empty and filled | Pass | |
| I am free, I am not free | Pass | Both seen in the database column admin reads. |
| Close and reopen | Pass | Language and mobile number remembered, Work Code never. Location went on without a new start. |
| Go to another app and back | Pass | Open screen and typed text kept. |
| Back button | Fail, then pass | First build left the app at once. Second build asks first. |
| End Work without a note | Fail, then pass | First build showed nothing. Second build says what is missing. |
| Airplane mode | Pass | Take a Break says there is no internet. Indoors the phone found no location for a few minutes and the app said so. One location was recorded offline, sent 37 seconds later, once, marked as offline. |
| Photo proof | Pass | Stored in the private bucket, "Proof sent" stays on screen. |
| Report a problem, then continue | Fail, then pass | Saved, but on the second build AP could then neither continue nor end the work. On the third build he continued it. The problem note was kept, and the history shows the wait apart from the running time. |
| End Work with a note | Pass | Third build, straight after continuing. Day and job Completed. |

Not repeated from the 14 November run: refusing the location question, five minutes with the screen locked, turning off a Work Code.

## Found and fixed

1. After reporting a problem the driver was stuck. Migration `20261223123000_m31_continue_after_driver_issue.sql` lets them continue or end the work. Completed work cannot be reopened, and work that never started cannot be ended. `20261223124500_m31_resume_after_issue_history_time.sql` keeps the waiting time out of the running time.
2. The phone's Back button closed open work without asking.
3. The Work tab never showed its messages, so End Work without a note, or any button without internet, looked dead.
4. Failures were shown in green. Only known good news is green now.
5. About 20 messages had no Telugu. A test now checks every error the app can raise.
6. The proof form said a note or a photo was enough. A photo needs an area and a note as well.
7. Problems below the last button were off the screen. They scroll into view.
8. A long heading ran outside its box, the status bar was white on cream, and Start Location stayed active while location was running.

The app was first thought to have crashed. Android's exit record shows it had not: the process never stopped.

## Still to do

- A longer outdoor run on a moving vehicle.
- Consider starting location again by itself after a break. Today the driver is asked to do it.
- Consider taking a photo from inside the app. Today the driver picks one from the gallery.
