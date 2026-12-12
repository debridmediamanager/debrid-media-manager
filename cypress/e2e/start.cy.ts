describe('Start Page (Unauthenticated)', () => {
	beforeEach(() => {
		cy.clearLocalStorage();
		cy.visit('/start');
	});

	it('renders the welcome heading and logo', () => {
		cy.contains('h1', 'Welcome to Debrid Media Manager').should('be.visible');
		cy.get('svg').should('exist');
	});

	it('offers all provider logins', () => {
		for (const name of [
			'Real Debrid',
			'AllDebrid',
			'Torbox',
			'Premiumize',
			'Offcloud',
			'Debrid-Link',
			'put.io',
		]) {
			cy.contains('button', 'Login with ' + name).should('be.visible');
		}
		cy.contains('a', 'Login with Easynews').should('have.attr', 'href', '/easynews/login');
	});

	it('opens provider sign-up links in a new tab', () => {
		for (const name of [
			'RealDebrid',
			'AllDebrid',
			'Torbox',
			'Premiumize',
			'Offcloud',
			'Debrid-Link',
			'put.io',
		]) {
			cy.get(`a[aria-label="Create an account with ${name}"]`).should(
				'have.attr',
				'target',
				'_blank'
			);
		}
	});

	it('explains browser storage and when the server keeps a key', () => {
		cy.contains('p', 'Your logins stay in your browser')
			.should('be.visible')
			.and('contain', 'Our server keeps a key')
			.and('contain', 'across devices if you turn that on');
	});

	it('links to the source repository', () => {
		cy.contains('a', 'Open source')
			.should('have.attr', 'target', '_blank')
			.and('have.attr', 'href', 'https://github.com/debridmediamanager/debrid-media-manager');
	});

	it('navigates to Real Debrid login on button click', () => {
		cy.contains('button', 'Login with Real Debrid').click();
		cy.url().should('include', '/realdebrid/login');
	});

	it('navigates to AllDebrid login on button click', () => {
		cy.contains('button', 'Login with AllDebrid').click();
		cy.url().should('include', '/alldebrid/login');
	});

	it('navigates to Torbox login on button click', () => {
		cy.contains('button', 'Login with Torbox').click();
		cy.url().should('include', '/torbox/login');
	});
});
