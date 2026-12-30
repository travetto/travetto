import { Component } from '@angular/core';
import { RouterLink, RouterModule } from '@angular/router';

@Component({
  imports: [RouterLink, RouterModule],
  selector: 'app-auth-web-oidc',
  templateUrl: './auth-web-oidc.component.html',
  styleUrls: []
})
export class AuthWebOidcComponent { }
