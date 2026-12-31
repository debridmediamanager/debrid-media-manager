import { PolicyPage } from '@/components/PolicyPage';

const EMAIL = 'support@debridmediamanager.com';

/** The privacy policy App Store and Google Play link to for DMM Mobile. */
export default function PrivacyPage() {
	return (
		<PolicyPage
			title="Privacy policy"
			intro={
				<p>
					For DMM Mobile, the Debrid Media Manager app for phones, tablets and TVs. Last
					updated 31 December 2026.
				</p>
			}
		>
			<section>
				<h2>The short version</h2>
				<ul>
					<li>No accounts of our own, no ads, no analytics or tracking tools.</li>
					<li>We never sell or share your data for advertising.</li>
					<li>
						Your debrid logins are kept on your device and, so your other devices get
						them too, on our server.
					</li>
				</ul>
			</section>
			<section>
				<h2>Your debrid logins</h2>
				<p>
					You sign in to debrid services such as Real-Debrid, AllDebrid, TorBox,
					Premiumize, Offcloud or Debrid-Link. The app keeps those logins in your
					device&rsquo;s secure storage (the iOS Keychain or Android&rsquo;s encrypted
					storage) and uses each one with the service it belongs to, which is also where
					your library and files come from. It also sends them to our server, for what the
					next two sections describe.
				</p>
			</section>
			<section>
				<h2>Remembered across devices</h2>
				<p>
					The app saves your debrid logins (API keys and sign-in tokens), your Trakt login
					and its settings on our server, so signing in to one service on another device,
					or on debridmediamanager.com, brings the others back. We check the logins with
					their services, keep a copy behind each one that is accepted, and hand it back
					only to someone who signs in with one of those logins. If you enter your own DMM
					server in Accounts, the app sends all of this there instead.
				</p>
				<p>
					The saved copy also holds what you saved on debridmediamanager.com, such as an
					Easynews login, your DMM API key, other accounts of a service and site settings.
					The app gets these with the copy and saves them back with it.
				</p>
				<p>
					When you disconnect a service in the app, the next sync removes its login from
					the copies behind the services you still have connected; if the app is offline
					or closed before that, the login can stay there. The copy behind the
					disconnected service&rsquo;s own account stays until you delete it. To delete
					your copies, open Settings on the website while signed in to those services and
					untick &ldquo;Remember my logins and settings across devices&rdquo;, or email
					us, also when that box is already off. The app saves a new copy when you sign in
					or change a setting.
				</p>
			</section>
			<section>
				<h2>Titles in your library</h2>
				<p>
					To show which film or show each file is, and its picture, sound and subtitles,
					the app sends the names and hashes of the releases in your library to our
					server, with a login to show the request is yours. We keep what a release is by
					its hash and name, not by who asked. For descriptions, episode names and air
					dates it asks our server and Trakt about the titles it shows. Posters and logos
					load straight from their image servers. Each of these sees your IP address.
				</p>
				<p>
					If you share a hash list, its link holds the names, hashes and sizes of the
					items in it, and its title may be what you had typed in the library search.
					Whoever has the link can read them.
				</p>
			</section>
			<section>
				<h2>Trakt and Simkl</h2>
				<p>
					If you connect Trakt or Simkl in Settings, the app sends it, where you gave it
					permission to, which films and episodes you play in the built-in player, how far
					you got and what you mark as watched, including what you marked before; removes
					there what you unmark or take off Continue Watching; and reads your history and
					your lists, on Trakt also the ones you liked. A Trakt login you made on
					debridmediamanager.com is used without asking again; you can disconnect it in
					Settings. Signing in to Trakt goes through our server. Your watch history goes
					straight to Trakt or Simkl, not to us.
				</p>
			</section>
			<section>
				<h2>Signing in a TV from your phone</h2>
				<p>
					The logins wait on our server for at most ten minutes and are handed to that TV
					once.
				</p>
			</section>
			<section>
				<h2>Search, on Android only</h2>
				<p>
					The app for iPhone, iPad and Apple TV only searches your own library, on the
					device, and does not open title pages on debridmediamanager.com. On Android,
					what you type in the Search tab goes to our server, which looks it up with Trakt
					and an anime catalogue. When you open a result there, the app hands your logins
					to our server behind a one-time code, so the page opens signed in. We delete
					them as soon as the page takes them, or after two minutes.
				</p>
			</section>
			<section>
				<h2>What our server keeps about you</h2>
				<ul>
					<li>The saved copy described above, until you delete it.</li>
					<li>
						Your IP address, for up to a day, to limit how often an address can make
						requests and to check that a TV and the phone signing it in are on the same
						network, and in server logs that we delete after a short time.
					</li>
				</ul>
				<p>
					Playing a file streams it from your debrid service, or hands it to the player
					app you chose. The demo films come from the Internet Archive and their subtitles
					from the Blender Foundation, which see your IP address. We keep no record of
					what you play.
				</p>
			</section>
			<section>
				<h2>Children</h2>
				<p>The app is not meant for children under 13.</p>
			</section>
			<section>
				<h2>Your rights and contact</h2>
				<p>
					Debrid Media Manager is run by Ben Adrian Sarmiento. To see, correct or delete
					what we keep about you, or for any privacy question, email{' '}
					<a href={`mailto:${EMAIL}`}>{EMAIL}</a>. If this policy changes, the date at the
					top changes with it.
				</p>
			</section>
		</PolicyPage>
	);
}
