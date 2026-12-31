import { importProvidersFrom, provideZonelessChangeDetection } from '@angular/core';
import { withInMemoryScrolling, provideRouter, Routes } from '@angular/router';
import { BrowserModule, bootstrapApplication } from '@angular/platform-browser';

import { AppComponent } from './app/app.component';
import { LandingComponent } from './app/landing/landing.component';
import { DocumentationComponent } from './app/documentation/documentation.component';

const routes: Routes = [
  {
    path: '',
    children: [
      { path: '', redirectTo: '/landing', pathMatch: 'full' },
      {
        path: 'landing',
        component: LandingComponent
      },
      {
        path: 'guide',
        loadComponent: () => import('./app/guide/guide.component').then(item => item.QuickstartGuideComponent),
      },
      {
        path: 'guide/todo-app',
        loadComponent: () => import('./app/documentation/gen/todo-app/todo-app.component').then(item => item.GuideComponent),
      },
      {
        path: 'blog',
        loadComponent: () => import('./app/blog/blog.component').then(item => item.BlogComponent)
      },
      {
        path: 'docs',
        component: DocumentationComponent,
        loadChildren: () => import('./app/documentation/documentation.module').then(item => item.ROUTES)
      }
    ]
  }, {
    path: '',
    pathMatch: 'full',
    component: AppComponent
  }
];

bootstrapApplication(AppComponent, {
  providers: [
    provideZonelessChangeDetection(),
    importProvidersFrom(BrowserModule),
    provideRouter(routes, withInMemoryScrolling({ scrollPositionRestoration: 'disabled' }))
  ]
})
  .catch(error => console.log(error));
