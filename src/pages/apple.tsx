import { PolicyPage } from '@/components/PolicyPage';
import Link from 'next/link';

/**
 * The App Store listing's Marketing URL for DMM Mobile on iPhone, iPad and Apple TV. It describes only what the App
 * Store app does: the Apple builds leave out the catalogue, title search and over-the-air fixes the Android app and
 * the website have, so this page names none of them (the listing pointed at the home page and /mobile before).
 */
export default function ApplePage() {
	return (
		<PolicyPage
			title="DMM Mobile for iPhone, iPad and Apple TV"
			backLink={false}
			intro={
				<p>
					DMM Mobile brings the films and shows already in your own debrid account
					together in one library and plays them, on iPhone, iPad and Apple TV. It is free
					and sells nothing.
				</p>
			}
		>
			<section>
				<h2>What it does</h2>
				<ul>
					<li>
						Shows the files in your Real-Debrid, AllDebrid, TorBox, Premiumize, Offcloud
						or Debrid-Link account as one library with posters, seasons and episodes.
					</li>
					<li>
						Plays them in the built-in player, with subtitles, resume, next episode,
						playback speed and a sleep timer, or in another player app you choose.
					</li>
					<li>
						Adds a magnet link to your own account, which does the transfer on its
						servers. The app runs no peer-to-peer client and hosts no content.
					</li>
					<li>
						Selects, removes duplicates and reinserts downloads where your service
						supports it.
					</li>
					<li>
						Connects Trakt or Simkl for watch history, your lists and a calendar of new
						episodes.
					</li>
					<li>
						On iPhone and iPad it also imports torrent files, takes shared links, backs
						up your library and can alert you to new episodes. On Apple TV you sign in
						by scanning a code with your phone.
					</li>
				</ul>
			</section>
			<section>
				<h2>Getting started</h2>
				<ul>
					<li>
						To look around first, choose &ldquo;Try the demo library&rdquo; on the
						sign-in screen. It plays open movies from the Blender Foundation.
					</li>
					<li>
						To use your own files, open Accounts and sign in to your debrid service or
						paste its API key. The app does not sell a debrid account.
					</li>
				</ul>
			</section>
			<section>
				<h2>More</h2>
				<p>
					<Link href="/support">Help and support</Link> ·{' '}
					<Link href="/privacy">Privacy policy</Link>
				</p>
			</section>
		</PolicyPage>
	);
}
